import pytest

from feedback_converter import converter, songsterr_cli


def test_exact_asset_identity_beats_generic_route_regardless_of_entry_order():
    metadata = {'arrangement_tones': [
        {'match_keys': ['lead'], 'base': 'wrong', 'definitions': []},
        {'match_keys': ['urn:application:xml:song_lead.xml'], 'base': 'correct', 'definitions': []}]}
    assert converter._tone_info_for_arrangement('songs/bin/generic/song_lead.sng', metadata)['base'] == 'correct'


def test_ambiguous_generic_fallback_does_not_silently_pick_first():
    metadata = {'arrangement_tones': [{'match_keys': ['lead'], 'base': 'a'},
                                     {'match_keys': ['lead'], 'base': 'b'}]}
    with pytest.raises(ValueError, match='Ambiguous tone metadata'):
        converter._tone_info_for_arrangement('songs/bin/generic/song_lead.sng', metadata)


def test_combo_is_not_a_substring_match_for_combo2():
    assert not converter._tone_match_key_matches_source('combo', 'songs/bin/generic/song_combo2.sng', 'song_combo2', 'lead')


def test_knob_normalization_preserves_opaque_names_and_values():
    knobs = {'': 64.0, ' ': 12, '0': 'original', 'Mix': 37.125123, 'future': {'preserve': True}}
    original = {'Name': 'Original', 'Volume': '-26.250S', 'GearList': {'PrePedal1': {
        'Key': 'Pedal_OctaveUp', 'KnobValues': knobs}}, 'opaque': {'keep': ['a', 3]}}
    normalized = converter._normalize_tone_definition(original)
    assert normalized['GearList']['PrePedal1']['KnobValues'] == knobs
    assert normalized['Volume'] == original['Volume']
    assert normalized['opaque'] == original['opaque']
    assert original['GearList']['PrePedal1']['KnobValues'] == knobs


def synthetic_song():
    guitar = {
        'title': 'Synthetic lead', 'instrument': 'Guitar', 'strings': 6,
        'tuning': [64, 59, 55, 50, 45, 40],
        'automations': {'tempo': [{'measure': 0, 'bpm': 120, 'type': 4}]},
        'measures': [{'signature': [4, 4], 'voices': [{'beats': [
            {'duration': [1, 4], 'notes': [{'string': 5, 'fret': 3, 'leftHandVibrato': True,
             'bend': {'points': [{'position': 0, 'tone': 0}, {'position': 60, 'tone': 100}]}}]},
            {'duration': [3, 4], 'notes': []}]}]}]}
    drums = {'title': 'Synthetic drums', 'instrument': 'Drums', 'measures': [
        {'signature': [4, 4], 'voices': [{'beats': [
            {'duration': [1, 4], 'notes': [{'fret': 38, 'ghost': True}]},
            {'duration': [3, 4], 'notes': []}]}]}]}
    return {'parts': [guitar, drums]}


def test_songsterr_creation_refuses_to_drop_selected_artwork(tmp_path, monkeypatch):
    monkeypatch.setattr(songsterr_cli, 'selected_song', lambda payload: (
        {'meta': {'title': 'Test', 'artist': 'Test'}, 'video_url': ''}, [0, 1], synthetic_song()))
    audio = tmp_path / 'audio.ogg'
    audio.write_bytes(b'OggS-fixture')
    monkeypatch.setattr(songsterr_cli, 'prepare_audio', lambda *a: audio)
    monkeypatch.setattr(songsterr_cli, 'prepare_cover', lambda *a: None)

    with pytest.raises(ValueError, match='Selected artwork could not be loaded'):
        songsterr_cli.create({
            'url': 'https://www.songsterr.com/a/wsa/test-s1',
            'selected_parts': [0, 1],
            'audio_path': str(audio),
            'output_path': str(tmp_path / 'incomplete.feedpak'),
            'cover_url': 'https://example.test/cover.jpg',
        })
    assert not (tmp_path / 'incomplete.feedpak').exists()
