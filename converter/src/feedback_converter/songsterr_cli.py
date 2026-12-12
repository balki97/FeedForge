"""JSON bridge used by the Electron desktop shell."""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
import math
import re
import urllib.parse
from pathlib import Path
from .feedpak import update_feedpak

from .songsterr import (
    feedpak_filename,
    fetch_synced_lyrics,
    inspect_songsterr,
    load_songsterr_selection,
    prepare_audio,
    prepare_cover,
    songsterr_to_tracks,
    write_feedpak,
    parse_lrc,
    YouTubeAudioError,
)


def progress(stage, **details):
    print("FEEDFORGE_PROGRESS " + json.dumps({"stage": stage, **details}), file=sys.stderr, flush=True)


def validate_url(value):
    value = str(value or "").strip()
    parsed = urllib.parse.urlsplit(value)
    if (parsed.scheme != "https" or parsed.hostname not in {"songsterr.com", "www.songsterr.com"}
            or parsed.username or parsed.password or parsed.port not in (None, 443)
            or not parsed.path.startswith("/a/wsa/") or len(value) > 2048):
        raise ValueError("Paste an HTTPS Songsterr tab link.")
    return value


def analyze(url):
    url = validate_url(url)
    progress("Reading song, arrangements and release artwork")
    song = inspect_songsterr(url)
    meta = song["meta"]
    progress("Finding synchronized LRC lyrics")
    lyrics = fetch_synced_lyrics(
        meta.get("artist") or "", meta.get("title") or "",
        song.get("album") or "", song.get("duration"),
    )
    tracks = [{key: track.get(key) for key in (
        "partId", "title", "instrument", "supported", "role",
        "isGuitar", "isBassGuitar", "isDrums",
    )} for track in song["tracks"]]
    authors = song.get("authors") or []
    return {
        "url": url, "song_id": meta.get("songId"),
        "title": meta.get("title") or "", "artist": meta.get("artist") or "",
        "album": song.get("album") or "", "year": song.get("year"),
        "duration": song.get("duration"), "video_url": song.get("video_url") or "",
        "cover_url": song.get("cover_url") or "", "cover_source": song.get("cover_source") or "",
        "release_id": song.get("release_id") or "", "genres": song.get("genres") or [],
        "author": ", ".join(item.get("name") or "" for item in authors if item.get("name")),
        "tracks": tracks, "selected_part_id": song["selected_part_id"], "lyrics": lyrics,
        "output_name": feedpak_filename(meta.get("artist") or "", meta.get("title") or "",
                                         song.get("album") or ""),
    }


def audio_source(payload, inspection):
    video = str(payload.get("video_url") or "").strip()
    if video:
        parsed = urllib.parse.urlsplit(video)
        video_id = (parsed.path.lstrip("/") if parsed.hostname == "youtu.be" else
                    urllib.parse.parse_qs(parsed.query).get("v", [""])[0] if parsed.path == "/watch" else
                    parsed.path.split("/")[-1] if parsed.path.startswith(("/shorts/", "/embed/", "/live/")) else "")
        if (len(video) > 2048 or parsed.scheme != "https" or
                parsed.hostname not in {"youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"} or
                parsed.username or parsed.password or parsed.port not in (None, 443) or
                not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id)):
            raise ValueError("Paste an HTTPS YouTube video link.")
        video = "https://www.youtube.com/watch?v=" + video_id
    source = payload.get("audio_path") or video or inspection.get("video_url")
    if not source:
        raise ValueError("Choose a replacement YouTube video or a local audio file.")
    return source


def selected_song(payload):
    validate_url(payload.get("url"))
    inspection = inspect_songsterr(payload["url"], enrich=False)
    selected = list(dict.fromkeys(int(value) for value in payload["selected_parts"]))
    song = load_songsterr_selection(inspection, selected)
    mode = payload.get("timing_mode", "songsterr")
    if mode not in {"songsterr", "score"}:
        raise ValueError("Choose Songsterr sync or score tempo.")
    if mode == "score":
        song = {**song, "video_points": []}
    return inspection, selected, song


def preview(payload):
    progress("Preparing audio preview and measure timing")
    inspection, _, song = selected_song(payload)
    audio, sync_points, source_url = prepare_song_audio(payload, inspection, Path(payload["preview_dir"]))
    if sync_points is not None and payload.get("timing_mode", "songsterr") == "songsterr":
        song = {**song, "video_points": sync_points}
    _, timeline = songsterr_to_tracks(song)
    waveform = audio_waveform(audio)
    return {"audio_path": str(audio), "audio_sync_points": sync_points, "source_url": source_url,
            "duration": waveform["duration"], "waveform": waveform["peaks"], "measures": [
        {"measure": index + 1, "time": info["start"]}
        for index, info in enumerate(timeline["measure_info"])]}


def audio_waveform(path, bins=1200):
    """Return normalized peaks for the visual sync editor."""
    try:
        import soundfile as sf
        with sf.SoundFile(path) as audio:
            duration = audio.frames / audio.samplerate if audio.samplerate else 0
            block = max(1, math.ceil(audio.frames / bins))
            peaks = []
            while len(peaks) < bins:
                samples = audio.read(block, dtype="float32", always_2d=True)
                if not len(samples):
                    break
                peaks.append(float(abs(samples).max()))
        maximum = max(peaks, default=0) or 1
        return {"duration": round(duration, 3),
                "peaks": [round(peak / maximum, 4) for peak in peaks]}
    except Exception:
        return {"duration": 0, "peaks": []}


def prepare_song_audio(payload, inspection, work):
    if payload.get("audio_path") or payload.get("video_url"):
        points = payload.get("audio_sync_points")
        if points is not None:
            if (not isinstance(points, list) or
                    any(not isinstance(value, (int, float)) or not math.isfinite(value) for value in points) or
                    any(right <= left for left, right in zip(points, points[1:]))):
                raise ValueError("Cached audio timing is invalid. Load its preview again.")
        return prepare_audio(audio_source(payload, inspection), work), points, payload.get("video_url") or ""
    candidates = inspection.get("video_candidates") or [
        {"url": audio_source(payload, inspection), "points": inspection.get("video_points") or []}]
    errors = []
    for index, candidate in enumerate(candidates):
        progress("Trying Songsterr audio" if index == 0 else "Trying an alternative recording listed by Songsterr",
                 source=candidate["url"])
        try:
            audio = prepare_audio(candidate["url"], work)
            return audio, candidate["points"], candidate["url"]
        except YouTubeAudioError as error:
            errors.append(str(error))
    raise YouTubeAudioError(f"None of the {len(candidates)} recordings listed by Songsterr could be downloaded. "
                            f"Find a replacement video or choose local audio. {errors[-1]}")


def search_videos(payload):
    import yt_dlp

    query = " ".join(str(payload.get(key) or "").strip() for key in ("artist", "title")).strip()
    if not query or len(query) > 300:
        raise ValueError("Enter an artist and song title before searching.")
    duration = float(payload.get("duration") or 0)
    if payload.get("url"):
        _, _, song = selected_song(payload)
        _, timeline = songsterr_to_tracks(song)
        duration = timeline["duration"]
    duration = duration if math.isfinite(duration) and duration > 0 else 0
    progress("Searching YouTube for replacement audio")
    with yt_dlp.YoutubeDL({"extract_flat": True, "quiet": True, "no_warnings": True,
                          "skip_download": True, "socket_timeout": 15, "retries": 1}) as downloader:
        results = downloader.extract_info("ytsearch5:" + query, download=False)
    videos = []
    for entry in (results or {}).get("entries") or []:
        if not entry or not re.fullmatch(r"[A-Za-z0-9_-]{11}", str(entry.get("id") or "")):
            continue
        length = entry.get("duration")
        length = float(length) if isinstance(length, (int, float)) and math.isfinite(length) and length > 0 else None
        videos.append({"url": "https://www.youtube.com/watch?v=" + entry["id"],
                       "title": entry.get("title") or "Untitled video",
                       "channel": entry.get("channel") or entry.get("uploader") or "",
                       "duration": length,
                       "duration_difference": round(abs(length - duration), 1) if length and duration else None})
    videos.sort(key=lambda video: video["duration_difference"] if video["duration_difference"] is not None else math.inf)
    return videos


def create(payload):
    validate_url(payload.get("url"))
    offset = float(payload.get("offset") or 0)
    if not math.isfinite(offset):
        raise ValueError("Chart offset must be a finite number of seconds.")
    progress("Downloading selected arrangements", title=payload.get("title"))
    inspection, selected, song = selected_song(payload)
    roles = {int(key): value for key, value in (payload.get("roles") or {}).items()}
    names = {int(key): str(value).strip()
             for key, value in (payload.get("names") or {}).items() if str(value).strip()}
    work = Path(tempfile.mkdtemp(prefix="feedforge-songsterr-audio-"))
    try:
        progress("Preparing audio", title=payload.get("title"))
        audio, sync_points, _ = prepare_song_audio(payload, inspection, work)
        if sync_points is not None and payload.get("timing_mode", "songsterr") == "songsterr":
            song = {**song, "video_points": sync_points}
        arrangements, timeline = songsterr_to_tracks(song)
        for part_id, arrangement in zip(selected, arrangements):
            arrangement["role"] = roles.get(part_id) or arrangement.get("role")
            if arrangement["role"] and arrangement["role"] not in {"lead", "rhythm", "combo", "bass", "drums"}:
                raise ValueError("Unsupported arrangement role")
            arrangement["name"] = names.get(part_id) or arrangement.get("name")
        progress("Preparing artwork", title=payload.get("title"))
        cover_source = payload.get("cover_path") or payload.get("cover_url")
        cover = prepare_cover(cover_source, work)
        if cover_source and not cover:
            raise ValueError("Selected artwork could not be loaded. Replace or remove it before creating the FeedPak.")
        author = str(payload.get("author") or "").strip()
        progress("Building and validating FeedPak", title=payload.get("title"))
        output = write_feedpak(
            arrangements, timeline, audio, payload["output_path"],
            title=payload.get("title") or inspection["meta"]["title"],
            artist=payload.get("artist") or inspection["meta"]["artist"],
            album=payload.get("album") or "", year=payload.get("year"),
            genres=payload.get("genres") or (),
            authors=([{"name": author, "role": "transcriber"}] if author else ()),
            cover_path=cover, lyrics=payload.get("lyrics") or (),
            lyrics_source="authored", source_urls=[payload["url"]],
            offset=offset,
        )
        warnings = []
        if payload.get("separateStems"):
            progress("Separating audio stems", title=payload.get("title"))
            result = update_feedpak(
                output, separate_stems=True, overwrite=True,
                demucs_url=payload.get("demucsUrl"), demucs_api_key=payload.get("demucsApiKey"),
                demucs_model=payload.get("demucsModel"), demucs_stems=payload.get("demucsStems"),
            )
            warnings.extend(warning.message for warning in result.warnings)
        return {"output_path": str(output), "arrangements": len(arrangements),
                "lyrics": sum(str(event.get("w") or "").endswith("+")
                              for event in payload.get("lyrics") or ()),
                "warnings": warnings}
    finally:
        try:
            shutil.rmtree(work)
        except OSError as exc:
            progress("Temporary audio cleanup failed", detail=str(exc))


def dispatch(request):
    """Deliberate JSON contract shared by development and packaged FeedForge."""
    action, payload = request.get("action"), request.get("payload")
    if action == "analyze":
        return analyze(payload)
    if action == "create":
        return create(payload)
    if action == "preview":
        return preview(payload)
    if action == "search":
        return search_videos(payload)
    if action == "lyrics":
        return fetch_synced_lyrics(payload.get("artist", ""), payload.get("title", ""),
                                  payload.get("album", ""), payload.get("duration"))
    if action == "lrc":
        return parse_lrc(payload)
    raise ValueError("Unknown Songsterr operation")


def create_batch(payloads):
    results = []
    for payload in payloads:
        try:
            results.append({"ok": True, **create(payload)})
        except Exception as exc:
            results.append({
                "ok": False,
                "title": payload.get("title") or payload.get("url") or "Song",
                "error": str(exc),
            })
    return {
        "results": results,
        "created": sum(bool(item["ok"]) for item in results),
        "failed": sum(not item["ok"] for item in results),
    }


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    analyze_parser = commands.add_parser("analyze")
    analyze_parser.add_argument("url")
    create_parser = commands.add_parser("create")
    create_parser.add_argument("payload", type=Path)
    batch_parser = commands.add_parser("batch")
    batch_parser.add_argument("payload", type=Path)
    lyrics_parser = commands.add_parser("lyrics")
    lyrics_parser.add_argument("--artist", required=True)
    lyrics_parser.add_argument("--title", required=True)
    lyrics_parser.add_argument("--album", default="")
    lyrics_parser.add_argument("--duration", type=float)
    args = parser.parse_args(argv)
    if args.command == "analyze":
        result = analyze(args.url)
    elif args.command == "create":
        result = create(json.loads(args.payload.read_text(encoding="utf-8")))
    elif args.command == "batch":
        result = create_batch(json.loads(args.payload.read_text(encoding="utf-8")))
    else:
        result = fetch_synced_lyrics(
            args.artist, args.title, args.album, args.duration)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
