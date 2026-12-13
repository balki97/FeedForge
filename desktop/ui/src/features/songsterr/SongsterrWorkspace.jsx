import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileAudio, FolderOpen, ImageIcon, LoaderCircle, Music2, RefreshCw, Search, Trash2, Upload, XCircle } from "lucide-react";
import { exportLyricEvents, lyricRows } from "./lyrics.mjs";
import SyncEditor from "./SyncEditor.jsx";

const api = window.feedbackConverter?.songsterr;

function roleOptions(track) {
  if (track.isDrums) return ["drums"];
  if (track.isBassGuitar) return ["bass"];
  return ["lead", "rhythm", "combo"];
}

function safeName(value) {
  return String(value || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[ .]+$/, "");
}

function outputName(form) {
  const base = [form.artist, form.title, form.album].filter(Boolean).join(" - ");
  return `${safeName(base) || "Songsterr Chart"}.feedpak`;
}

function songEditor(result, selectedParts = [result.selected_part_id]) {
  const selected = new Set(selectedParts);
  const fetchedCover = {
    url: result.cover_url || "", path: "", preview: "",
    source: result.cover_source || "No release artwork found"
  };
  return {
    song: result,
    form: {
      title: result.title, artist: result.artist, album: result.album,
      year: result.year || "", author: result.author || ""
    },
    tracks: result.tracks.map((track) => ({
      ...track,
      selected: track.supported && selected.has(track.partId),
      role: track.role || roleOptions(track)[0],
      name: track.title || track.instrument || roleOptions(track)[0]
    })),
    lyrics: lyricRows(result.lyrics?.events),
    lyricsEnabled: Boolean(result.lyrics?.events?.length),
    cover: fetchedCover,
    fetchedCover,
    audioPath: ""
  };
}

export default function SongsterrWorkspace({ active, outputDir: sharedOutputDir, setOutputDir, onCreated, requestConversion, skipExisting = false }) {
  const [defaultOutput, setDefaultOutput] = useState("");
  const outputDir = sharedOutputDir || defaultOutput;
  const [url, setUrl] = useState("");
  const [song, setSong] = useState(null);
  const [form, setForm] = useState({ title: "", artist: "", album: "", year: "", author: "" });
  const [tracks, setTracks] = useState([]);
  const [lyrics, setLyrics] = useState([]);
  const [lyricsEnabled, setLyricsEnabled] = useState(true);
  const [cover, setCover] = useState({ url: "", path: "", preview: "", source: "" });
  const [fetchedCover, setFetchedCover] = useState(null);
  const [audioPath, setAudioPath] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [timingMode, setTimingMode] = useState("songsterr");
  const [audioPreview, setAudioPreview] = useState(null);
  const [previewTime, setPreviewTime] = useState(0);
  const [previewVolume, setPreviewVolume] = useState(1);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [selectedLyric, setSelectedLyric] = useState(null);
  const [timingHistory, setTimingHistory] = useState({ undo: [], redo: [] });
  const audioRef = useRef(null);
  const audioSectionRef = useRef(null);
  const stopRequestedRef = useRef(false);
  const [videoChoices, setVideoChoices] = useState(null);
  const [audioRecovery, setAudioRecovery] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);
  const [batch, setBatch] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [offset, setOffset] = useState(0);
  const [progress, setProgress] = useState(null);
  const [results, setResults] = useState([]);
  const [stopping, setStopping] = useState(false);
  useEffect(() => api.onProgress(setProgress), []);

  useEffect(() => { if (!sharedOutputDir) api.defaults().then((value) => setDefaultOutput(value.output_dir)).catch(error => setNotice({ type: "error", text: error.message })); }, []);

  const selectedTracks = useMemo(() => tracks.filter((track) => track.selected), [tracks]);
  const coverPreview = cover.preview || cover.url;
  const chartTime = previewTime - Number(offset || 0);
  const previewMeasure = audioPreview?.measures?.findLast((measure) => measure.time <= chartTime);
  function loadEditor(entry) {
    setVideoChoices(null);
    setAudioRecovery(false);
    setSong(entry.song);
    setForm(entry.form);
    setTracks(entry.tracks);
    setLyrics(entry.lyrics);
    setLyricsEnabled(entry.lyricsEnabled);
    setCover(entry.cover);
    setFetchedCover(entry.fetchedCover);
    setAudioPath(entry.audioPath);
    setVideoUrl(entry.videoUrl || "");
    setTimingMode(entry.timingMode || "songsterr");
    setAudioPreview(entry.audioPreview || null);
    setPreviewTime(0);
    setSelectedLyric(null);
    setTimingHistory({ undo: [], redo: [] });
    setOffset(entry.offset || 0);
  }

  function currentEditor() {
    return { song, form, tracks, lyrics, lyricsEnabled, cover, fetchedCover, audioPath, videoUrl, timingMode, audioPreview, offset };
  }

  function selectSong(index) {
    if (index === activeIndex) return;
    const saved = currentEditor();
    setBatch((current) => current.map((entry, position) => position === activeIndex ? saved : entry));
    loadEditor(batch[index]);
    setActiveIndex(index);
  }

  const batchStrip = useRef(null);
  useEffect(() => {
    if (!active || busy || !song || batch.length < 2) return;
    function switchSong(event) {
      if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
          event.defaultPrevented || event.repeat || event.isComposing ||
          event.target?.isContentEditable || event.target?.closest?.("input, textarea, select") ||
          document.querySelector("dialog[open]")) return;
      const previous = event.key === "{" || event.key === "[";
      const next = event.key === "}" || event.key === "]";
      if (!previous && !next) return;
      event.preventDefault();
      const index = (activeIndex + (previous ? -1 : 1) + batch.length) % batch.length;
      selectSong(index);
      const strip = batchStrip.current;
      const button = strip.children[index];
      if (strip.contains(document.activeElement)) button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
    }
    window.addEventListener("keydown", switchSong);
    return () => window.removeEventListener("keydown", switchSong);
  });

  async function analyze() {
    const urls = [...new Set(url.split(/\s+/).map((value) => value.trim()).filter(Boolean))];
    if (!urls.length) return setNotice({ type: "error", text: "Paste at least one Songsterr tab link." });
    if (busy) return;
    setBusy("analyze");
    setProgress(null);
    setNotice({ type: "info", text: `Reading ${urls.length} Songsterr link${urls.length === 1 ? "" : "s"}, release artwork, and synchronized LRC lyrics…` });
    try {
      const results = [];
      for (const value of urls) results.push(await api.analyze(value));
      const grouped = new Map();
      results.forEach((result) => {
        const key = String(result.song_id || `${result.artist}\0${result.title}`).toLowerCase();
        const existing = grouped.get(key);
        if (existing) existing.selectedParts.add(result.selected_part_id);
        else grouped.set(key, { result, selectedParts: new Set([result.selected_part_id]) });
      });
      const editors = [...grouped.values()]
        .sort((left, right) => `${left.result.artist}\0${left.result.title}`.localeCompare(`${right.result.artist}\0${right.result.title}`))
        .map(({ result, selectedParts }) => songEditor(result, [...selectedParts]));
      setBatch(editors);
      setActiveIndex(0);
      loadEditor(editors[0]);
      setNotice({
        type: "success",
        text: editors.length === 1
          ? `Found ${editors[0].tracks.filter((item) => item.supported).length} chartable arrangements and ${editors[0].lyrics.length} timed lyric lines. Use Preview & sync before creating the FeedPak.`
          : `Sorted ${urls.length} links into ${editors.length} songs. Review each song, then export them together.`
      });
    } catch (error) {
      setSong(null);
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy("");
    }
  }

  function updateTrack(partId, values) {
    setAudioPreview(null);
    setTracks((current) => current.map((track) => track.partId === partId ? { ...track, ...values } : track));
  }

  function updateLyric(index, values) {
    changeTiming({lyrics: lyrics.map((line, lineIndex) => lineIndex === index ? { ...line, ...values } : line)});
  }

  async function retryLyrics() {
    setBusy("lyrics");
    setNotice({ type: "info", text: "Searching synchronized LRC catalogs…" });
    try {
      const result = await api.findLyrics({
        artist: form.artist, title: form.title, album: form.album,
        duration: song.duration
      });
      setSong((current) => ({ ...current, lyrics: result }));
      const lines = lyricRows(result.events);
      changeTiming({lyrics: lines});
      setLyricsEnabled(Boolean(lines.length));
      setNotice(lines.length
        ? { type: "success", text: `Found ${lines.length} timed lyric lines from ${result.provider} (${result.match_method} match).` }
        : { type: "error", text: result.message || "No reliable timed lyrics were found." });
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy("");
    }
  }

  async function replaceCover() {
    const selected = await api.pickCover();
    if (selected) setCover({ url: "", path: selected.path, preview: selected.preview, source: "Custom artwork" });
  }

  async function chooseAudio() {
    const selected = await api.pickAudio();
    if (selected) { setAudioPath(selected); setAudioPreview(null); setOffset(0); }
  }

  async function preparePreview() {
    setBusy("preview");
    setAudioPreview(null);
    try {
      const result = await api.preview({ url: song.url, selected_parts: selectedTracks.map(track => track.partId),
        audio_path: audioPath, video_url: videoUrl, timing_mode: timingMode });
      setAudioPreview(result);
      setPreviewTime(0);
      setTimingHistory({ undo: [], redo: [] });
      setAudioRecovery(false);
      setNotice(null);
    } catch (error) { setNotice({ type: "error", text: error.message }); }
    finally { setBusy(""); }
  }

  async function searchVideos() {
    setBusy("search");
    setVideoChoices(null);
    try { setVideoChoices(await api.searchVideos({artist: form.artist, title: form.title,
      url: song.url, timing_mode: timingMode,
      selected_parts: (selectedTracks.length ? selectedTracks : tracks.filter(track => track.supported).slice(0, 1)).map(track => track.partId)})); }
    catch (error) { setNotice({type: "error", text: `YouTube search failed. Paste a link or choose local audio. ${error.message}`}); }
    finally { setBusy(""); }
  }

  function showAudioEditor() {
    requestAnimationFrame(() => audioSectionRef.current?.scrollIntoView({behavior: "smooth", block: "start"}));
  }

  async function chooseOutput() {
    const selected = await api.pickOutput();
    if (selected) setOutputDir(selected);
  }

  async function createFeedPak() {
    if (!selectedTracks.length) return setNotice({ type: "error", text: "Select at least one arrangement." });
    if (!outputDir) return setNotice({ type: "error", text: "Choose an output folder." });
    setBusy("prepare");
    stopRequestedRef.current = false;
    setStopping(false);
    setResults([]);
    setProgress(null);
    setNotice({ type: "info", text: "Preparing charts and audio…" });
    try {
      const live = currentEditor();
      const jobs = batch.map((entry, index) => ({...(index === activeIndex ? live : entry)}));
      // Resolve audio before creating any files, so a failed source can be
      // repaired without losing edits or repeating completed batch exports.
      for (const [index, entry] of jobs.entries()) {
        if (stopRequestedRef.current) break;
        const parts = entry.tracks.filter(track => track.selected).map(track => track.partId);
        if (!parts.length) throw new Error(`${entry.form.title} has no selected arrangements.`);
        entry.skipExisting = false;
        if (skipExisting) {
          const existing = await api.checkOutput({url: entry.song.url, selected_parts: parts,
            output_dir: outputDir, output_name: outputName(entry.form)});
          entry.skipExisting = existing.skipped;
          if (existing.skipped) continue;
        }
        if (entry.audioPreview) continue;
        try {
          entry.audioPreview = await api.preview({url: entry.song.url, selected_parts: parts,
            audio_path: entry.audioPath, video_url: entry.videoUrl || "", timing_mode: entry.timingMode || "songsterr"});
        } catch (error) {
          setBatch([...jobs]);
          loadEditor(entry);
          setActiveIndex(index);
          setAudioRecovery(true);
          setNotice({type: "error", text: `Couldn't prepare ${entry.form.title}. Your edits are kept; no FeedPaks were created. ${error.message}`});
          showAudioEditor();
          return;
        }
        if (index === activeIndex) setAudioPreview(entry.audioPreview);
        if (entry.audioPath || entry.videoUrl) {
          setBatch([...jobs]);
          loadEditor(entry);
          setActiveIndex(index);
          setNotice({type: "info", text: `Replacement audio is ready for ${entry.form.title}. Check its sync, then select Create again.`});
          showAudioEditor();
          return;
        }
      }
      setBatch([...jobs]);
      if (stopRequestedRef.current) {
        setNotice({type: "info", text: "Stopped before export. Your edits and prepared audio are kept."});
        return;
      }
      const stemOptions = jobs.every(entry => entry.skipExisting) ? {} : await requestConversion();
      if (!stemOptions) return;
      setBusy("create");
      const payloads = jobs.map((entry) => {
        const chosen = entry.tracks.filter((track) => track.selected);
        return {
          ...stemOptions,
          url: entry.song.url,
          offset: Number(entry.offset || 0),
          video_url: entry.videoUrl || "",
          timing_mode: entry.timingMode || "songsterr",
          title: entry.form.title,
          artist: entry.form.artist,
          album: entry.form.album,
          year: entry.form.year ? Number(entry.form.year) : null,
          author: entry.form.author,
          genres: entry.song.genres,
          selected_parts: chosen.map((track) => track.partId),
          roles: Object.fromEntries(chosen.map((track) => [track.partId, track.role])),
          names: Object.fromEntries(chosen.map((track) => [track.partId, track.name])),
          cover_url: entry.cover.url,
          cover_path: entry.cover.path,
          lyrics: entry.lyricsEnabled ? exportLyricEvents(entry.lyrics) : [],
          audio_path: entry.audioPreview?.audio_path || entry.audioPath,
          audio_sync_points: entry.audioPreview?.audio_sync_points,
          skip_existing: skipExisting,
          output_dir: outputDir,
          output_name: outputName(entry.form)
        };
      });
      const empty = payloads.findIndex((payload) => !payload.selected_parts.length);
      if (empty >= 0) throw new Error(`${jobs[empty].form.artist} — ${jobs[empty].form.title} has no selected arrangements.`);
      const result = payloads.length === 1
        ? await api.create(payloads[0])
        : await api.createBatch(payloads);
      setBatch(jobs);
      const completed = payloads.length === 1 ? [{ok: true, ...result}] : result.results;
      setResults(completed);
      onCreated(completed.filter(row => row.ok && !row.skipped).map(row => row.output_path));
      if (payloads.length === 1) {
        setNotice({ type: "success", text: result.skipped ? "Skipped: this FeedPak already exists in the output folder." : `FeedPak created with ${result.arrangements} arrangements and ${result.lyrics} timed lyric lines.` });
      } else {
        const failures = result.results.filter((item) => !item.ok);
        setNotice(failures.length
          ? { type: "error", text: `Created ${result.created} of ${payloads.length} FeedPaks. ${failures.map((item) => `${item.title}: ${item.error}`).join(" · ")}` }
          : { type: "success", text: `Created ${result.created} FeedPaks${result.existing ? `; skipped ${result.existing} existing` : ""}${result.skipped ? `; ${result.skipped} stopped before starting` : ""} in ${outputDir}.` });
      }
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setBusy("");
    }
  }

  async function guarded(action) {
    try { await action(); } catch (error) { setNotice({type: "error", text: error.message}); }
  }
  async function importLyrics() {
    const events = await api.importLrc();
    if (!events) return;
    changeTiming({lyrics: lyricRows(events)});
    setLyricsEnabled(Boolean(events.length));
    setSong(current => ({...current, lyrics: {provider: "LRC file", events}}));
  }
  function seekPreview(time) {
    const duration = Number(audioPreview?.duration) || Number(audioRef.current?.duration) || 0;
    const next = Math.max(0, Math.min(duration || Infinity, Number(time) || 0));
    if (audioRef.current) audioRef.current.currentTime = next;
    setPreviewTime(next);
  }
  function changeTiming(change) {
    setTimingHistory(current => ({undo: [...current.undo, {offset, lyrics}].slice(-100), redo: []}));
    if (change.offset !== undefined) setOffset(change.offset);
    if (change.lyrics !== undefined) setLyrics(change.lyrics);
  }
  function restoreTiming(direction) {
    const stack = timingHistory[direction];
    if (!stack.length) return;
    const saved = stack.at(-1);
    const other = direction === 'undo' ? 'redo' : 'undo';
    setTimingHistory({...timingHistory, [direction]:stack.slice(0,-1), [other]:[...timingHistory[other], {offset, lyrics}].slice(-100)});
    setOffset(saved.offset);
    setLyrics(saved.lyrics);
    setSelectedLyric(null);
  }
  return <section className="songsterr-workspace" aria-label="Create from Songsterr">
    <div className="source-entry">
      <label>Songsterr tab links<textarea aria-label="Songsterr tab links" value={url} disabled={Boolean(busy)} onChange={event => setUrl(event.target.value)} onKeyDown={event => {if (event.ctrlKey && event.key === 'Enter' && !busy) analyze();}} placeholder="Paste one or more Songsterr tab links, one per line" /></label>
      <button className="primary" onClick={analyze} disabled={Boolean(busy)}><Search size={16}/> {busy === 'analyze' ? 'Reading links…' : 'Read links'}</button>
    </div>
    {notice && <div role={notice.type === 'error' ? 'alert' : 'status'} className={`workflow-notice ${notice.type}`}>{notice.type === 'error' ? <XCircle size={17}/> : <InfoIcon/>}<span>{notice.text}</span></div>}
    {busy && <div role="status" className="job-stage"><LoaderCircle size={16} className="spin"/><span>{progress?.stage || 'Working…'}{progress?.total > 1 ? ` · Song ${progress.index} of ${progress.total}` : ''}</span>{['prepare', 'create'].includes(busy) && batch.length > 1 && <button disabled={stopping} onClick={() => guarded(async () => {stopRequestedRef.current = true; setStopping(true); await api.cancel();})}>{stopping ? 'Stopping after current song' : 'Stop after current song'}</button>}</div>}
    {!song ? <div className="workflow-empty"><Music2 size={30}/><p>Paste a Songsterr link to begin.</p></div> : <>
      {batch.length > 1 && <>
        <div className="batch-heading">
          <strong>Song {activeIndex + 1} of {batch.length}</strong>
          <span><kbd>Shift [</kbd> Previous <kbd>Shift ]</kbd> Next</span>
        </div>
        <div ref={batchStrip} className="song-batch" role="group" aria-label="Songs in this batch">
          {batch.map((entry, index) => <button key={entry.song.song_id || index}
            aria-pressed={index === activeIndex} disabled={Boolean(busy)} onClick={() => selectSong(index)}>
            <span>{index + 1}</span><strong>{index === activeIndex ? form.title : entry.form.title}</strong>
            <small>{index === activeIndex ? form.artist : entry.form.artist}</small>
          </button>)}
        </div>
      </>}
      <fieldset className="song-editor" disabled={Boolean(busy)}>
        <section className="editor-section release-editor"><h2>Release & credits</h2><div className="release-fields"><div className="artwork-editor"><div className="artwork-preview">{coverPreview ? <img src={coverPreview} alt="Album artwork"/> : <ImageIcon size={32}/>}</div><div className="compact-actions"><button title="Replace artwork" aria-label="Replace artwork" onClick={() => guarded(replaceCover)}><Upload size={15}/></button><button title="Restore release artwork" aria-label="Restore release artwork" disabled={!fetchedCover?.url} onClick={() => setCover(fetchedCover)}><RefreshCw size={15}/></button><button title="Remove artwork" aria-label="Remove artwork" onClick={() => setCover({url:'',path:'',preview:'',source:'No cover'})}><Trash2 size={15}/></button></div><small>{cover.source}</small></div><div className="form-grid">{[['title','Song title'],['artist','Artist'],['album','Album'],['year','Year'],['author','Charter / author']].map(([key,label]) => <label key={key}>{label}<input value={form[key]} onChange={event => setForm({...form,[key]:event.target.value})}/></label>)}</div></div></section>
        <section className="editor-section"><div className="section-heading"><h2>Arrangements</h2><span>{selectedTracks.length} selected</span></div><div className="table-scroll"><table className="arrangement-table"><thead><tr><th>Include / source part</th><th>In-game name</th><th>Role</th></tr></thead><tbody>{tracks.map(track => <tr key={track.partId}><td><label className="check-row"><input type="checkbox" checked={Boolean(track.selected)} disabled={!track.supported} onChange={event => updateTrack(track.partId,{selected:event.target.checked})}/><span>{track.title || track.instrument}<small>{track.isDrums ? 'Drums' : track.isBassGuitar ? 'Bass' : track.isGuitar ? 'Guitar' : 'This instrument is not supported'}</small></span></label></td><td>{track.supported && <input aria-label={`Name for ${track.title || track.partId}`} value={track.name} disabled={!track.selected} onChange={event => updateTrack(track.partId,{name:event.target.value})}/>}</td><td>{track.supported && <select aria-label={`Role for ${track.title || track.partId}`} value={track.role} disabled={!track.selected} onChange={event => updateTrack(track.partId,{role:event.target.value})}>{roleOptions(track).map(role => <option key={role}>{role}</option>)}</select>}</td></tr>)}</tbody></table></div></section>
        <section className="editor-section audio-editor" ref={audioSectionRef}><h2>Audio & output</h2>
          {audioRecovery && <p className="workflow-notice">Retry the linked audio, search YouTube, or choose your own source below.</p>}
          <div className="compact-actions"><button onClick={searchVideos}><Search size={15}/> Find replacement videos</button></div>
          {videoChoices && <div className="video-choices" aria-label="Replacement videos">
            <p className="muted">{videoChoices.length ? 'Lengths are compared with the chart. A similar length does not guarantee the same recording; check sync before exporting.' : 'No videos found. Paste a link or choose local audio.'}</p>
            {videoChoices.map(video => <div className="video-choice" key={video.url}><div><strong>{video.title}</strong><small>{video.channel || 'Unknown channel'} · {video.duration ? `${Math.floor(video.duration / 60)}:${String(Math.floor(video.duration % 60)).padStart(2,'0')}` : 'Length unavailable'}{video.duration_difference != null ? ` · ${video.duration_difference}s length difference` : ''}</small></div><button onClick={() => {setVideoUrl(video.url); setAudioPath(''); setAudioPreview(null); setOffset(0); setVideoChoices(null); setNotice({type:'info',text:'Replacement selected. Load its preview to check sync before creating the FeedPak.'});}}>Use this video</button></div>)}
          </div>}
          <div className="form-grid">
            <div><label>Replacement YouTube video<input type="url" value={videoUrl} placeholder={song.video_url || "https://www.youtube.com/watch?v=…"} onChange={event => { setVideoUrl(event.target.value); setAudioPath(""); setAudioPreview(null); setOffset(0); }}/></label>
              <p className="file-value">{audioPath || (videoUrl ? "Using your replacement video" : song.video_url || "Choose a video or local audio")}</p>
              <div className="compact-actions"><button onClick={() => guarded(chooseAudio)}><FileAudio size={15}/> Choose audio</button>{(audioPath || videoUrl) && <button onClick={() => {setAudioPath(''); setVideoUrl(''); setAudioPreview(null); setOffset(0);}}>Restore Songsterr audio</button>}</div>
            </div>
            <div><span className="field-label">Output folder</span><p className="file-value">{outputDir || 'Choose a folder'}</p><button onClick={() => guarded(chooseOutput)}><FolderOpen size={15}/> Choose folder</button></div>
          </div>
          <div className="audio-sync">
            <div className="section-heading"><h3>Preview & sync</h3><button disabled={!selectedTracks.length} onClick={preparePreview}>Prepare preview</button></div>
            <div className="form-grid">
              <label>Chart timing<select value={timingMode} onChange={event => {setTimingMode(event.target.value); setAudioPreview(null); setOffset(0);}}><option value="songsterr">Songsterr sync</option><option value="score">Score tempo</option></select></label>
              <label>Chart offset (seconds)<input type="number" step="0.01" value={offset} onChange={event => changeTiming({offset:event.target.value})}/></label>
            </div>
            <p className="muted">Listen before exporting. Positive offsets move the chart and LRC lyrics later; negative offsets move both earlier. If alignment drifts, check that the audio is the same performance; a single offset cannot correct tempo differences.</p>
            {audioPreview && <>
              {audioPreview.source_url && <p className="file-value">Preview source: {audioPreview.source_url}</p>}
              <SyncEditor key={audioPreview.audio_url} preview={audioPreview} lyrics={lyrics} lyricsEnabled={lyricsEnabled}
                volume={previewVolume} muted={previewMuted} onVolume={setPreviewVolume} onMute={setPreviewMuted}
                offset={offset} currentTime={previewTime} currentMeasure={previewMeasure?.measure} audioRef={audioRef}
                onSeek={seekPreview} onTime={setPreviewTime} selectedLyric={selectedLyric} onSelectLyric={setSelectedLyric}
                onChange={changeTiming} onUndo={() => restoreTiming('undo')} onRedo={() => restoreTiming('redo')}
                canUndo={Boolean(timingHistory.undo.length)} canRedo={Boolean(timingHistory.redo.length)} active={active}
                onError={text => setNotice({type:'error', text})}/>
            </>}
          </div>
        </section>
        <section className="editor-section lyrics-editor"><div className="section-heading"><h2>LRC lyrics</h2><div className="compact-actions"><button onClick={() => guarded(importLyrics)}><Upload size={15}/> Import LRC</button><button onClick={retryLyrics}><RefreshCw size={15}/> Find LRC</button></div></div><label className="check-row"><input type="checkbox" checked={lyricsEnabled} disabled={!lyrics.length} onChange={event => setLyricsEnabled(event.target.checked)}/> Include {lyrics.length} timed lines</label><p className="muted">{song.lyrics?.provider || song.lyrics?.message || 'No synchronized LRC lyrics found. Import an .lrc file or search again.'}</p>{lyrics.length > 0 && <div className="lyrics-table"><div className="lyric-labels"><span>Audio seconds</span><span>Lyric line</span></div>{lyrics.map((line,index) => <div className={index === selectedLyric ? 'lyric-row active' : 'lyric-row'} key={index}><input aria-label={`Time for lyric ${index+1}`} type="number" min="0" step="0.01" value={Number((Number(line.t) + Number(offset || 0)).toFixed(3))} onFocus={() => setSelectedLyric(index)} onChange={event => updateLyric(index,{t:Number(event.target.value) - Number(offset || 0)})}/><input aria-label={`Lyric ${index+1}`} value={line.text} onFocus={() => setSelectedLyric(index)} onChange={event => updateLyric(index,{text:event.target.value})}/></div>)}</div>}</section>
      </fieldset>
      <footer className="creation-footer"><div><strong>{outputName(form)}</strong><small>{skipExisting ? "Existing output files are skipped." : "Existing files are kept; duplicates get a numbered filename."}</small></div><button className="primary" onClick={createFeedPak} disabled={Boolean(busy) || !selectedTracks.length}><Download size={17}/> {batch.length > 1 ? `Create ${batch.length} FeedPaks` : 'Create FeedPak'}</button></footer>
      {results.length > 0 && <section className="creation-results" aria-label="Creation results"><h2>Results</h2>{results.map((row,index) => <div key={index} className={row.ok ? 'result-ok' : 'result-failed'}>{row.ok ? <Check size={16}/> : <XCircle size={16}/>}<span>{row.skipped ? "Skipped existing: " : ""}{row.output_path || row.title}{row.error && <small>{row.error}</small>}{row.warnings?.map(warning => <small key={warning}>{warning}</small>)}</span>{row.ok && <button onClick={() => api.reveal(row.output_path)}>Show in folder</button>}</div>)}</section>}
    </>}
  </section>;
}

function InfoIcon() { return <Music2 size={17}/>; }
