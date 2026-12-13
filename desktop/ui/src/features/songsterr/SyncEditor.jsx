import { useEffect, useRef, useState } from "react";
import { stampLyric, shiftLyrics } from "./sync.mjs";

export default function SyncEditor({ preview, lyrics, lyricsEnabled, offset, currentTime,
  volume, muted, onVolume, onMute,
  currentMeasure, audioRef, onSeek, onTime, selectedLyric, onSelectLyric,
  onChange, onUndo, onRedo, canUndo, canRedo, onError, active }) {
  const [zoom, setZoom] = useState(20);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(.05);
  const [measureIndex, setMeasureIndex] = useState(0);
  const [loopStart, setLoopStart] = useState(null);
  const [loopEnd, setLoopEnd] = useState(null);
  const [loop, setLoop] = useState(false);
  const [advance, setAdvance] = useState(true);
  const [message, setMessage] = useState('');
  const index = Math.min(selectedLyric ?? 0, Math.max(0, lyrics.length - 1));
  const line = lyrics[index];
  // Retiming can move a line past its neighbours without changing the editor order.
  const chartTime = currentTime - Number(offset || 0);
  let liveIndex = -1;
  if (lyricsEnabled) {
    lyrics.forEach((item, i) => {
      if (item.text.trim() && Number(item.t) <= chartTime &&
          (liveIndex < 0 || Number(item.t) >= Number(lyrics[liveIndex].t))) liveIndex = i;
    });
  }
  const latest = lyrics[liveIndex];
  const liveLine = latest && chartTime < Number(latest.t) + Number(latest.d || 3) ? latest : null;
  const measure = preview.measures?.[measureIndex];
  const validLoop = loopStart !== null && loopEnd !== null && loopEnd - loopStart >= .1;
  const now = () => Number(audioRef.current?.currentTime) || 0;
  useEffect(() => { if (audioRef.current) audioRef.current.playbackRate = speed; }, [speed, preview.audio_url]);
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted, preview.audio_url]);
  useEffect(() => { if (!active) audioRef.current?.pause(); }, [active]);
  useEffect(() => {
    if (!playing) return;
    let frame;
    const tick = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (loop && validLoop && (audio.currentTime >= loopEnd || audio.currentTime < loopStart)) audio.currentTime = loopStart;
      onTime(audio.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, loop, validLoop, loopStart, loopEnd, onTime]);
  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) return audio.pause();
    try { await audio.play(); } catch { onError('Audio could not be played. Prepare the preview again.'); }
  }
  function stamp() {
    if (!line || !lyricsEnabled) return;
    const time = now();
    onChange({lyrics: stampLyric(lyrics, index, time, offset)});
    setMessage(`Line ${index + 1} set to ${formatTime(time)}.`);
    if (advance && index < lyrics.length - 1) onSelectLyric(index + 1);
  }
  return <div className="sync-studio" aria-label="Timing editor" onKeyDown={event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input, textarea, select, button') || event.repeat) return;
    if (event.code === 'Space') { event.preventDefault(); togglePlayback(); }
    if (event.key.toLowerCase() === 't') { event.preventDefault(); stamp(); }
  }}>
    <audio ref={audioRef} src={preview.audio_url} preload="metadata" aria-label="Song audio preview"
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => {
        if (loop && validLoop) { onSeek(loopStart); audioRef.current?.play().catch(() => setPlaying(false)); }
        else setPlaying(false);
      }} onTimeUpdate={event => onTime(event.currentTarget.currentTime)}
      onError={() => onError('Audio preview could not be played. Prepare it again or choose local audio.')}/>
    <div className="sync-toolbar">
      <div className="compact-actions"><button onClick={() => onSeek(now() - 5)} aria-label="Back five seconds">−5s</button>
        <button className="primary" onClick={togglePlayback}>{playing ? 'Pause' : 'Play'}</button>
        <button onClick={() => onSeek(now() + 5)} aria-label="Forward five seconds">+5s</button></div>
      <output className="sync-clock">{formatTime(currentTime)} <small>/ {formatTime(preview.duration)}</small></output>
      <div className="preview-volume">
        <label>Volume <span>{muted ? 'Muted' : `${Math.round(volume * 100)}%`}</span>
          <input type="range" aria-label="Preview volume" min="0" max="100" step="1" value={Math.round(volume * 100)}
            onChange={event => {onVolume(Number(event.target.value) / 100); onMute(false);}}/>
        </label>
        <button aria-label={muted ? 'Unmute preview' : 'Mute preview'} aria-pressed={muted} onClick={() => onMute(!muted)}>{muted ? 'Unmute' : 'Mute'}</button>
      </div>
      <label>Listen at<select aria-label="Playback speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}>{[.5,.75,1].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
      <label>Waveform<select aria-label="Waveform zoom" value={zoom} onChange={event => setZoom(Number(event.target.value))}>{[5,10,20,40,0].map(value => <option key={value} value={value}>{value ? `${value} seconds` : 'Whole song'}</option>)}</select></label>
      <div className="compact-actions"><button disabled={!canUndo} onClick={onUndo}>Undo timing</button><button disabled={!canRedo} onClick={onRedo}>Redo timing</button></div>
    </div>
    <SyncTimeline preview={preview} lyrics={lyricsEnabled ? lyrics : []} offset={offset} zoom={zoom}
      currentTime={currentTime} currentMeasure={currentMeasure} onSeek={onSeek}
      onSelectLyric={(next, time) => { onSelectLyric(next); onSeek(time); }}/>
    <input className="song-position" type="range" aria-label="Position in whole song" min="0" max={preview.duration || 1} step=".01" value={currentTime} onChange={event => onSeek(Number(event.target.value))}/>
    <div className="sync-readout" role="group" aria-label="Now playing">
      <span>{currentMeasure == null ? 'Before first measure' : `Measure ${currentMeasure}`}</span>
      {liveLine ? <button onClick={() => onSelectLyric(liveIndex)} title="Select this lyric for editing">
        <strong>{liveLine.text}</strong><small>Select line {liveIndex + 1}</small>
      </button> : <span className="sync-gap">{lyricsEnabled ? 'No LRC line at this point' : 'Lyrics off'}</span>}
    </div>
    <div className="sync-loop">
      <button onClick={() => {setLoopStart(now()); setLoop(false);}}>Set loop start{loopStart !== null ? ` · ${formatTime(loopStart)}` : ''}</button>
      <button onClick={() => {setLoopEnd(now()); setLoop(false);}}>Set loop end{loopEnd !== null ? ` · ${formatTime(loopEnd)}` : ''}</button>
      <button aria-pressed={loop} disabled={!validLoop} onClick={() => {setLoop(!loop); if (!loop) onSeek(loopStart);}}>{loop ? 'Stop looping' : 'Loop section'}</button>
      <small>Space: play / pause · T: time the selected lyric (when the waveform is focused)</small>
    </div>
    <div className="timing-panels">
      <section className="timing-panel" aria-label="Chart alignment">
        <h4>1. Align the chart</h4><p>Pause on a measure’s first beat, choose its number, then align.</p>
        <div className="sync-controls"><label>Measure<select value={measureIndex} onChange={event => setMeasureIndex(Number(event.target.value))}>{(preview.measures || []).map((item,i) => <option key={item.measure} value={i}>Measure {item.measure}</option>)}</select></label>
          <button disabled={!measure} onClick={() => {onChange({offset:Number((now() - measure.time).toFixed(3))});setMessage(`Measure ${measure.measure} aligned.`);}}>Align to playhead</button>
          <button disabled={!measure} onClick={() => onSeek(measure.time + Number(offset || 0))}>Listen here</button></div>
        <div className="sync-controls"><label>Adjustment step<select value={step} onChange={event => setStep(Number(event.target.value))}>{[.01,.05,.1,.5].map(value => <option key={value} value={value}>{value * 1000} ms</option>)}</select></label>
          <button onClick={() => onChange({offset:Number((Number(offset || 0) - step).toFixed(3))})}>Chart earlier</button>
          <button onClick={() => onChange({offset:Number((Number(offset || 0) + step).toFixed(3))})}>Chart later</button></div>
        <div className="compact-actions"><button disabled={!Number(offset)} onClick={() => onChange({offset:0})}>Reset alignment</button><small>Offset: {Number(offset || 0).toFixed(3)}s</small></div>
        <small>Chart adjustments move the lyrics with it. They do not fix tempo drift.</small>
      </section>
      <section className="timing-panel" aria-label="Lyric timing">
        <h4>2. Time the lyrics</h4><p>Play the audio and stamp each line when you hear it start.</p>
        {!line || !lyricsEnabled ? <p className="muted">Import or enable LRC lyrics below to time them here.</p> : <>
          <div className="sync-controls"><button aria-label="Previous lyric" disabled={index === 0} onClick={() => onSelectLyric(index - 1)}>←</button>
            <label>Selected line<select aria-label="Selected lyric line" value={index} onChange={event => onSelectLyric(Number(event.target.value))}>{lyrics.map((item,i) => <option key={i} value={i}>{i + 1}. {item.text}</option>)}</select></label>
            <button aria-label="Next lyric" disabled={index === lyrics.length - 1} onClick={() => onSelectLyric(index + 1)}>→</button></div>
          <div className="selected-lyric"><textarea aria-label="Selected lyric text" rows="2" value={line.text} onChange={event => onChange({lyrics:lyrics.map((item,i) => i === index ? {...item,text:event.target.value} : item)})}/><small>{formatTime(Number(line.t) + Number(offset || 0))} in audio</small></div>
          <div className="compact-actions"><button className="primary" onClick={stamp}>Set line to now</button><button onClick={() => onSeek(Number(line.t) + Number(offset || 0))}>Listen to line</button></div>
          <label className="check-row"><input type="checkbox" checked={advance} onChange={event => setAdvance(event.target.checked)}/>Advance to next line after setting time</label>
          <div className="compact-actions"><button onClick={() => onChange({lyrics:shiftLyrics(lyrics, -step, offset, index)})}>Line earlier</button><button onClick={() => onChange({lyrics:shiftLyrics(lyrics, step, offset, index)})}>Line later</button>
          <button onClick={() => onChange({lyrics:shiftLyrics(lyrics, -step, offset)})}>All lyrics earlier</button><button onClick={() => onChange({lyrics:shiftLyrics(lyrics, step, offset)})}>All lyrics later</button></div>
          <small>Uses the selected adjustment step. Lyric-only changes leave the chart in place.</small>
        </>}
      </section>
    </div>
    <p className="sync-feedback" role="status">{message || 'Timing changes are included when you create the FeedPak. Playback speed only affects this preview.'}</p>
  </div>;
}

function formatTime(value) {
  const seconds = Math.max(0, Number(value) || 0);
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;
}

function SyncTimeline({ preview, lyrics, offset, currentTime, currentMeasure, onSeek, onSelectLyric, zoom }) {
  const dragWindow = useRef(null);
  const [dragRange, setDragRange] = useState(null);
  const measures = preview.measures || [];
  const peaks = preview.waveform || [];
  const duration = Number(preview.duration) || Math.max(1, measures.at(-1)?.time + 8 || 1);
  const windowDuration = dragRange?.duration || Math.min(duration, zoom || duration);
  const windowStart = dragRange?.start ?? Math.max(0, Math.min(duration - windowDuration, currentTime - windowDuration / 2));
  const windowEnd = windowStart + windowDuration;
  const x = (time) => ((Number(time) || 0) - windowStart) / windowDuration * 1000;
  const visibleMeasures = measures.filter(measure => {
    const time = measure.time + Number(offset || 0);
    return time >= windowStart && time <= windowEnd;
  });
  const visibleLyrics = lyrics.map((line, index) => ({
    line, index, time: Number(line.t) + Number(offset || 0)
  })).filter(item => item.time >= windowStart && item.time <= windowEnd);
  const visiblePeaks = peaks.map((peak, index) => ({
    peak, time: (index + .5) / peaks.length * duration
  })).filter(item => item.time >= windowStart && item.time <= windowEnd);
  const seek = (event, range = dragWindow.current || { start: windowStart, duration: windowDuration }) => {
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(range.start + (event.clientX - box.left) / box.width * range.duration);
  };
  return <>
    <div className="sync-timeline" role="slider" tabIndex="0" aria-label="Audio sync timeline"
      aria-valuemin="0" aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(currentTime)}
      onPointerDown={event => {
        dragWindow.current = { start: windowStart, duration: windowDuration };
        setDragRange(dragWindow.current);
        event.currentTarget.setPointerCapture(event.pointerId);
        seek(event, dragWindow.current);
      }}
      onPointerMove={event => { if (event.buttons === 1 && dragWindow.current) seek(event); }}
      onPointerUp={event => { event.currentTarget.releasePointerCapture(event.pointerId); dragWindow.current = null; setDragRange(null); }}
      onPointerCancel={() => { dragWindow.current = null; setDragRange(null); }}
      onKeyDown={event => {
        const step = event.shiftKey ? .05 : 1;
        if (event.key === 'ArrowLeft') { event.preventDefault(); onSeek(Math.max(0, currentTime - step)); }
        if (event.key === 'ArrowRight') { event.preventDefault(); onSeek(Math.min(duration, currentTime + step)); }
      }}>
      <svg viewBox="0 0 1000 184" preserveAspectRatio="none" aria-hidden="true">
        <line className="waveform-center" x1="0" x2="1000" y1="86" y2="86"/>
        {visiblePeaks.map(({ peak, time }, index) => <line className="waveform-bar" key={index}
          x1={x(time)} x2={x(time)} y1={86 - peak * 70} y2={86 + peak * 70}/>) }
        {visibleMeasures.map(measure => <g key={measure.measure}>
          <line className={measure.measure === currentMeasure ? 'measure-marker active' : 'measure-marker'}
            x1={x(measure.time + Number(offset || 0))} x2={x(measure.time + Number(offset || 0))} y1="4" y2="164"/>
          <text x={x(measure.time + Number(offset || 0)) + 5} y="17">M{measure.measure}</text>
        </g>)}
        {visibleLyrics.map(({ line, index, time }) => <g className="lyric-hit" key={index}
          onPointerDown={event => { event.stopPropagation(); onSelectLyric(index, time); }}>
          <line className="lyric-marker-hitbox" x1={x(time)} x2={x(time)} y1="142" y2="180"/>
          <line className="lyric-marker" x1={x(time)} x2={x(time)} y1="154" y2="177"/>
          <title>{line.text}</title>
        </g>)}
        <line className="sync-playhead" x1={x(currentTime)} x2={x(currentTime)} y1="0" y2="180"/>
      </svg>
      <span className="timeline-start">{formatTime(windowStart)}</span><span className="timeline-current">{formatTime(currentTime)}</span><span className="timeline-end">{formatTime(windowEnd)}</span>
    </div>
    <div className="timeline-legend"><span><i className="measure-key"/>Measures</span><span><i className="lyric-key"/>Lyrics</span><small>Drag to seek · arrows: 1s · Shift + arrows: 50ms</small></div>
  </>;
}

