const rounded = value => Number(value.toFixed(3));

export function stampLyric(lines, index, audioTime, offset = 0) {
  return lines.map((line, i) => i === index ? {...line, t: rounded(Math.max(0, audioTime) - Number(offset || 0))} : line);
}

export function shiftLyrics(lines, delta, offset = 0, index = null) {
  const selected = lines.filter((_, i) => index === null || i === index);
  if (!selected.length) return lines;
  // Keep the relative timing of a group while preventing starts before the audio.
  const earliest = Math.min(...selected.map(line => Number(line.t) + Number(offset || 0)));
  const shift = Math.max(delta, -earliest);
  return lines.map((line, i) => index === null || i === index ? {...line, t:rounded(Number(line.t) + shift)} : line);
}
