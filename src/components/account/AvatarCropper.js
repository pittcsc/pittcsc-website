import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  INITIAL_CROP,
  MAX_ZOOM,
  moveCrop,
  photoSize,
  renderCrop,
  rotateCrop,
  zoomCrop,
} from "../../lib/account/avatar-crop.mjs";

const NUDGES = {
  ArrowLeft: [-0.02, 0],
  ArrowRight: [0.02, 0],
  ArrowUp: [0, -0.02],
  ArrowDown: [0, 0.02],
};

function CroppedPhoto({ photo, crop }) {
  const size = photoSize(photo, crop);
  return (
    <img
      src={photo.url}
      alt=""
      draggable={false}
      style={{
        left: `${(0.5 + crop.x) * 100}%`,
        top: `${(0.5 + crop.y) * 100}%`,
        width: `${size.width * 100}%`,
        height: `${size.height * 100}%`,
        transform: `translate(-50%, -50%) rotate(${crop.rotation}deg)`,
      }}
    />
  );
}

// `cropRef.current.toBlob()` returns the framed photo, ready to upload.
export default function AvatarCropper({ file, disabled, cropRef, onInvalid }) {
  const [photo, setPhoto] = useState(null);
  const [crop, setCrop] = useState(INITIAL_CROP);
  const drag = useRef(null);
  const frame = useRef(null);
  const invalid = useRef(onInvalid);
  useEffect(() => {
    invalid.current = onInvalid;
  }, [onInvalid]);

  useEffect(() => {
    let current = true;
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (!current) return;
      setCrop(INITIAL_CROP);
      setPhoto({
        url,
        image,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    };
    image.onerror = () => {
      if (current) invalid.current();
    };
    image.src = url;
    return () => {
      current = false;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  // The file input leaves the page once a photo is chosen, so keyboard focus
  // moves to the crop area that replaces it.
  useEffect(() => {
    if (photo) frame.current?.focus({ preventScroll: true });
  }, [photo]);

  useImperativeHandle(
    cropRef,
    () => ({
      toBlob() {
        if (!photo) throw new Error("Your photo is still loading. Try again.");
        return renderCrop(photo.image, photo, crop);
      },
    }),
    [photo, crop],
  );

  if (!photo) return <p role="status">Loading your photo…</p>;

  function onPointerMove(event) {
    const last = drag.current;
    if (!last || last.id !== event.pointerId) return;
    const side = event.currentTarget.clientWidth;
    const dx = (event.clientX - last.x) / side;
    const dy = (event.clientY - last.y) / side;
    drag.current = { id: last.id, x: event.clientX, y: event.clientY };
    setCrop((value) => moveCrop(photo, value, dx, dy));
  }
  const endDrag = (event) => {
    if (drag.current?.id === event.pointerId) drag.current = null;
  };

  return (
    <div className="csc-avatar-cropper">
      <div
        ref={frame}
        className="csc-avatar-crop-frame"
        role="group"
        tabIndex={0}
        aria-label="Position your photo. Drag it or use the arrow keys."
        onPointerDown={(event) => {
          if (disabled || drag.current || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
        }}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={(event) => {
          const nudge = NUDGES[event.key];
          if (!nudge || disabled) return;
          event.preventDefault();
          setCrop((value) => moveCrop(photo, value, ...nudge));
        }}
      >
        <CroppedPhoto photo={photo} crop={crop} />
        <span className="csc-avatar-crop-mask" aria-hidden="true" />
      </div>
      <div className="csc-avatar-crop-side">
        <div className="csc-avatar-crop-previews" aria-hidden="true">
          <p>Preview</p>
          <span className="csc-avatar-crop-preview">
            <CroppedPhoto photo={photo} crop={crop} />
          </span>
          <span className="csc-avatar-crop-preview csc-avatar-crop-preview--small">
            <CroppedPhoto photo={photo} crop={crop} />
          </span>
        </div>
        <label htmlFor="avatar-zoom">Zoom</label>
        <input
          id="avatar-zoom"
          className="csc-field-bare"
          type="range"
          min="1"
          max={MAX_ZOOM}
          step="0.01"
          value={crop.zoom}
          aria-valuetext={`${Math.round(crop.zoom * 100)}%`}
          disabled={disabled}
          onChange={(event) => {
            const zoom = Number(event.target.value);
            setCrop((value) => zoomCrop(photo, value, zoom));
          }}
        />
        <div className="csc-avatar-crop-tools">
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={disabled}
            onClick={() => setCrop((value) => rotateCrop(photo, value, false))}
          >
            <span aria-hidden="true">↺</span> Rotate left
          </button>
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={disabled}
            onClick={() => setCrop((value) => rotateCrop(photo, value, true))}
          >
            <span aria-hidden="true">↻</span> Rotate right
          </button>
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={disabled}
            onClick={() => setCrop(INITIAL_CROP)}
          >
            Reset
          </button>
        </div>
        <p className="csc-account-file-help">
          Drag the photo to position it. Large photos are resized for you.
        </p>
      </div>
    </div>
  );
}
