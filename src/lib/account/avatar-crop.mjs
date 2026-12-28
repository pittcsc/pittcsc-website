// Geometry for the profile picture editor. The crop is a square frame of side
// 1; x and y are the photo's center relative to the frame's center, in frame
// widths, so the same crop draws at any preview or output size.

export const MAX_ZOOM = 4;
const MAX_OUTPUT = 1024;
const MIN_OUTPUT = 256;
const MIME_TYPE = "image/jpeg";

export const INITIAL_CROP = Object.freeze({
  zoom: 1,
  rotation: 0,
  x: 0,
  y: 0,
});

// Size of the unrotated photo in frame widths. At zoom 1 its short side
// exactly fills the frame.
export function photoSize(photo, crop) {
  const scale = crop.zoom / Math.min(photo.width, photo.height);
  return { width: photo.width * scale, height: photo.height * scale };
}

// Keeps the zoom in range and the photo covering the whole frame.
export function clampCrop(photo, crop) {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, crop.zoom));
  const size = photoSize(photo, { zoom });
  const sideways = crop.rotation % 180 !== 0;
  const limit = (length, value) => {
    const room = Math.max(0, (length - 1) / 2);
    return Math.min(room, Math.max(-room, value));
  };
  return {
    zoom,
    rotation: crop.rotation,
    x: limit(sideways ? size.height : size.width, crop.x),
    y: limit(sideways ? size.width : size.height, crop.y),
  };
}

export function moveCrop(photo, crop, dx, dy) {
  return clampCrop(photo, { ...crop, x: crop.x + dx, y: crop.y + dy });
}

// Zooms around the middle of the frame, so the framed subject stays put.
export function zoomCrop(photo, crop, zoom) {
  const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const ratio = next / crop.zoom;
  return clampCrop(photo, {
    ...crop,
    zoom: next,
    x: crop.x * ratio,
    y: crop.y * ratio,
  });
}

export function rotateCrop(photo, crop, clockwise) {
  return clampCrop(photo, {
    ...crop,
    rotation: (crop.rotation + (clockwise ? 90 : 270)) % 360,
    x: clockwise ? -crop.y : crop.y,
    y: clockwise ? crop.x : -crop.x,
  });
}

// Large photos shrink to MAX_OUTPUT, well inside the API's size limits.
export function outputSize(photo, crop) {
  const cropped = Math.round(Math.min(photo.width, photo.height) / crop.zoom);
  return Math.min(MAX_OUTPUT, Math.max(MIN_OUTPUT, cropped));
}

// Decoding through an <img> applies the camera's EXIF orientation.
export function renderCrop(image, photo, crop) {
  const side = outputSize(photo, crop);
  const size = photoSize(photo, crop);
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // JPEG has no transparency.
  context.fillRect(0, 0, side, side);
  context.imageSmoothingQuality = "high";
  context.translate((0.5 + crop.x) * side, (0.5 + crop.y) * side);
  context.rotate((crop.rotation * Math.PI) / 180);
  context.drawImage(
    image,
    (-size.width / 2) * side,
    (-size.height / 2) * side,
    size.width * side,
    size.height * side,
  );
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(new Error("Your photo could not be prepared. Try again.")),
      MIME_TYPE,
      0.9,
    );
  });
}
