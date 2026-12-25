import json
from zipfile import ZipFile

import pytest

from feedback_converter import songsterr


def export_chart(tmp_path, *beats):
    part = {"tuning": [64, 59, 55, 50, 45, 40], "measures": [
        {"voices": [{"beats": [{"duration": [1, 4], **beat} for beat in beats]}]}
    ]}
    timeline = songsterr.build_timeline([part])
    chart = songsterr.part_to_arrangement(part, timeline)
    audio = tmp_path / "placeholder.ogg"
    audio.touch()
    path = tmp_path / "test.feedpak"
    songsterr.write_feedpak([chart], timeline, audio, path, title="Test", artist="Test")
    with ZipFile(path) as archive:
        return json.loads(archive.read("arrangements/lead.json"))


@pytest.mark.parametrize("flags,linked", [
    ({"slide": "legato"}, True),
    ({"slide": "abovelegato"}, True),
    ({"slide": "belowlegato"}, True),
    ({"slide": "aboveshift"}, False),
    ({"slide": "belowshift"}, False),
    ({"slide": "shift"}, False),
    ({"slide": True}, False),
    ({"slide": "legato", "ln": False}, False),
    ({"slide": "legato", "slideTo": 4}, True),
    ({"slide": "shift", "linkNext": True}, True),
    ({"slideTo": 4, "ln": True}, True),
])
def test_slide_link_in_export(tmp_path, flags, linked):
    chart = export_chart(tmp_path, {"notes": [{"string": 0, "fret": 2, **flags}]},
                         {"notes": [{"string": 0, "fret": 4}]})
    source, target = chart["notes"]
    assert source["sl"] == target["f"]
    assert source.get("ln", False) is linked
    assert "ln" not in target
    assert source["sus"] == (target["t"] - source["t"] if linked else 0.475)
    assert chart["phrases"][0]["levels"][-1]["notes"] == chart["notes"]


def test_chord_links_are_per_string(tmp_path):
    chart = export_chart(tmp_path, {"notes": [
        {"string": 0, "fret": 2, "slide": "legato"},
        {"string": 1, "fret": 3, "slide": "shift"},
        {"string": 2, "fret": 6, "slideTo": 0, "ln": True},
    ]}, {"notes": [{"string": 2, "fret": 0}, {"string": 1, "fret": 5},
                  {"string": 0, "fret": 4}]})
    source, target = chart["chords"]
    assert [(n["sl"], n.get("ln", False), n["sus"]) for n in source["notes"]] == [
        (4, True, 0.5), (5, False, 0.475), (0, True, 0.5)]
    assert all("ln" not in n for n in target["notes"])
    assert chart["phrases"][0]["levels"][-1]["chords"] == chart["chords"]


def test_let_ring_and_unpitched_slides_do_not_link(tmp_path):
    chart = export_chart(tmp_path, {"letRing": True, "notes": [{"string": 0, "fret": 2}]},
                         {"notes": [{"string": 0, "fret": 4, "letRing": True, "slide": "downwards"}]})
    assert all("ln" not in n and n["sus"] == 0.5 for n in chart["notes"])
    assert chart["notes"][1]["slu"] == 0


@pytest.mark.parametrize("prefix", ["above", "below"])
@pytest.mark.parametrize("direction,target", [("downwards", 0), ("upwards", 24)])
def test_combined_unpitched_slide(tmp_path, prefix, direction, target):
    chart = export_chart(tmp_path, {"notes": [
        {"string": 0, "fret": 2, "slide": prefix + direction}]})
    source, = chart["notes"]
    assert source["slu"] == target and "ln" not in source


def test_tied_slide_into_chord(tmp_path):
    chart = export_chart(tmp_path, {"notes": [{"string": 0, "fret": 2}]},
                         {"notes": [{"string": 0, "tie": True, "slide": "legato"}]},
                         {"notes": [{"string": 0, "fret": 4}, {"string": 1, "fret": 5}]})
    source, = chart["notes"]
    assert source["ln"] and source["sl"] == 4 and source["sus"] == 1


def test_no_inferred_link_across_rest(tmp_path):
    chart = export_chart(tmp_path, {"notes": [{"string": 0, "fret": 2, "slide": "legato"}]},
                         {"notes": []}, {"notes": [{"string": 0, "fret": 4}]})
    assert "ln" not in chart["notes"][0]


def test_chord_to_single_chain_honors_note_override_and_explicit_target(tmp_path):
    chart = export_chart(tmp_path, {"linkNext": True, "notes": [
        {"string": 0, "fret": 2, "slide": "shift"},
        {"string": 1, "fret": 3, "ln": False},
    ]}, {"notes": [{"string": 0, "fret": 4, "slide": "legato"}]},
        {"notes": [{"string": 0, "fret": 6, "slide": "legato", "slideTo": 7}]},
        {"notes": [{"string": 0, "fret": 8}]})
    start, other = chart["chords"][0]["notes"]
    middle, mismatch, end = chart["notes"]
    assert start["ln"] and start["sl"] == 4 and start["sus"] == 0.5
    assert middle["ln"] and middle["sl"] == 6 and middle["sus"] == 0.5
    assert mismatch["sl"] == 7
    assert all("ln" not in n for n in (other, mismatch, end))
    for level in chart["phrases"][0]["levels"]:
        times = {event["t"] for event in level["notes"] + level["chords"]}
        chain = {chart["chords"][0]["t"], middle["t"], mismatch["t"]}
        assert times.isdisjoint(chain) or chain <= times


def test_linked_chord_across_difficulty_boundary():
    from feedback_converter.difficulty import ensure_difficulty

    chart = {"notes": [{"t": t, "s": 0, "f": 4} for t in (0, 1, 2, 4, 5, 6, 7)],
             "chords": [{"t": 3, "notes": [
                 {"s": 0, "f": 2, "sl": 4, "sus": 1, "ln": True}]}]}
    ensure_difficulty(chart, sections=[{"time": 4}], duration=8, keep_slides=True)
    first, second = chart["phrases"]
    assert all(level["chords"] == chart["chords"] for level in first["levels"])
    assert all(level["notes"][0]["t"] == 4 for level in second["levels"])
    assert len(first["levels"][0]["notes"]) < 3
