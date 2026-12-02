export function scorePixels(pixels, width, height) {
  const gray = [];
  let light = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const value = .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
    light += value;
    gray.push(value);
  }
  const average = light / gray.length;
  let edges = 0;
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const i = y * width + x;
      edges += Math.abs(gray[i] - gray[i - 1]) + Math.abs(gray[i] - gray[i - width]);
    }
  }
  return { quality: Math.min(edges / gray.length, 60) - Math.abs(average - 127) * .26,
    signature: gray.map(value => value - average) };
}
export function selectPhotos(photos, count) {
  const ranked = [...photos].sort((a, b) => b.quality - a.quality);
  const distinct = [];
  const similar = [];
  for (const photo of ranked) {
    const duplicate = distinct.some(other =>
      photo.signature.reduce((sum, value, index) => sum + Math.abs(value - other.signature[index]), 0)
        / photo.signature.length < 13);
    (duplicate ? similar : distinct).push(photo);
  }
  const size = count === 'auto' ? (distinct.length >= 5 ? 5 : 4) : Number(count);
  return [...distinct, ...similar].slice(0, size);
}
export function slots(size) {
  if (size === 1) return [[36, 36, 1008, 1050]];
  const columns = size - 1;
  const width = (1008 - 12 * (columns - 1)) / columns;
  return [[36, 36, 1008, 704], ...Array.from({length: columns},
    (_, i) => [36 + i * (width + 12), 752, width, 334])];
}
export function captions({title, highlight, resource}) {
  return {
    social: [`A look back at ${title} with GDG.`, highlight, 'Thanks to everyone who joined us!', resource && `Session resources: ${resource}`].filter(Boolean).join('\n\n'),
    whatsapp: [`📸 Here’s the recap from ${title}!`, highlight, 'Thanks for joining us.', resource && `Resources: ${resource}`].filter(Boolean).join('\n')
  };
}

export function cropWindow(imageWidth, imageHeight, frameWidth, frameHeight, zoom = 100, x = 50, y = 50) {
  const scale = Math.max(frameWidth / imageWidth, frameHeight / imageHeight) * zoom / 100;
  const width = Math.min(imageWidth, frameWidth / scale);
  const height = Math.min(imageHeight, frameHeight / scale);
  return { x: (imageWidth - width) * x / 100, y: (imageHeight - height) * y / 100, width, height };
}
