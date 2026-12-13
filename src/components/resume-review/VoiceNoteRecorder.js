import React, { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faMicrophone,
  faPause,
  faPlay,
  faStop,
} from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";

function getSupportedAudioMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

function formatSeconds(msOrSec, isMs = false) {
  const totalSec = Math.max(0, Math.round(isMs ? msOrSec / 1000 : msOrSec));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function VoiceNotePlayer({ audioNote, shareToken = "" }) {
  const audioRef = useRef(null);
  const [srcUrl, setSrcUrl] = useState("");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(
    audioNote?.durationMs ? audioNote.durationMs / 1000 : 0,
  );
  const [error, setError] = useState("");

  useEffect(() => {
    if (!audioNote?.id || !process.env.GATSBY_API_URL) return undefined;
    let cancelled = false;
    let objectUrl = "";
    setSrcUrl("");
    setError("");
    setPlaying(false);

    async function fetchAudio() {
      try {
        const headers = {};
        try {
          const sdk = await getAuthClient();
          const { data } = await sdk.auth.getSession();
          if (data?.session?.access_token) {
            headers.Authorization = `Bearer ${data.session.access_token}`;
          }
        } catch {
          // Shared public review links may not have an auth session.
        }
        const apiBase = process.env.GATSBY_API_URL.replace(/\/$/, "");
        const tokenQuery = shareToken
          ? `?token=${encodeURIComponent(shareToken)}`
          : "";
        const res = await fetch(
          `${apiBase}/resume-reviews/audio/${audioNote.id}${tokenQuery}`,
          { headers, cache: "no-store" },
        );
        if (!res.ok) throw new Error("Could not load voice note.");
        const blob = await res.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrcUrl(objectUrl);
      } catch (err) {
        if (!cancelled) setError(err?.message || "Audio unavailable.");
      }
    }

    void fetchAudio();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [audioNote?.id, shareToken]);

  const onLoadedMetadata = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.duration === Infinity || Number.isNaN(el.duration)) {
      el.currentTime = 1e101;
      const onSeeked = () => {
        el.removeEventListener("timeupdate", onSeeked);
        el.currentTime = 0;
        if (Number.isFinite(el.duration)) setDuration(el.duration);
      };
      el.addEventListener("timeupdate", onSeeked);
    } else if (Number.isFinite(el.duration)) {
      setDuration(el.duration);
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      void el.play().catch(() => {});
    }
  };

  if (error) {
    return <span className="text-xs opacity-75">{error}</span>;
  }

  return (
    <div className="flex items-center gap-2 rounded-md border border-white/10 px-2 py-1 text-xs">
      {audioNote.authorName && (
        <span title={audioNote.quoted ? "Quoted voice note" : "Voice note"}>
          {audioNote.authorName}
        </span>
      )}
      <button
        type="button"
        className="csc-rr-btn is-icon"
        style={{ width: 26, height: 26 }}
        onClick={togglePlay}
        disabled={!srcUrl}
        aria-label={playing ? "Pause voice note" : "Play voice note"}
      >
        <FontAwesomeIcon icon={playing ? faPause : faPlay} />
      </button>
      <input
        type="range"
        min={0}
        max={Math.max(0.1, duration || 1)}
        step={0.1}
        value={Math.min(currentTime, duration || 1)}
        onChange={(e) => {
          const sec = Number(e.target.value);
          setCurrentTime(sec);
          if (audioRef.current) audioRef.current.currentTime = sec;
        }}
        className="w-24"
        aria-label="Voice note position"
      />
      <span className="tabular-nums opacity-80">
        {formatSeconds(currentTime)} / {formatSeconds(duration)}
      </span>
      {srcUrl && (
        <audio
          ref={audioRef}
          src={srcUrl}
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={() =>
            setCurrentTime(audioRef.current?.currentTime || 0)
          }
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      )}
    </div>
  );
}

export default function VoiceNoteRecorder({
  candidateUserId,
  reviewId = "",
  resumeAssetId,
  sourceReviewId,
  getDraftId,
  commentId,
  request,
  userID,
  disabled,
  onUploaded,
}) {
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState("");
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const startTimeRef = useRef(0);
  const timerRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      if (recorderRef.current) {
        recorderRef.current.onstop = null;
        recorderRef.current.ondataavailable = null;
        if (recorderRef.current.state !== "inactive") {
          try {
            recorderRef.current.stop();
          } catch {}
        }
      }
      streamRef.current?.getTracks?.().forEach((t) => t.stop());
    };
  }, []);

  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    recorderRef.current?.stop?.();
  };

  const startRecording = async () => {
    if (disabled || recording || uploading) return;
    setError("");
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError("Voice recording is not supported in this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const mimeType = getSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      startTimeRef.current = Date.now();
      setElapsedMs(0);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setRecording(false);
        const durationMs = Math.max(200, Date.now() - startTimeRef.current);
        const rawType = (recorder.mimeType || mimeType || "audio/webm").split(
          ";",
        )[0];
        const blob = new Blob(chunksRef.current, { type: rawType });
        if (!blob.size) return;
        setUploading(true);
        try {
          const query = new URLSearchParams({
            commentId,
            durationMs: String(durationMs),
            assetId: resumeAssetId,
            audioId: globalThis.crypto.randomUUID(),
          });
          if (reviewId) query.set("reviewId", reviewId);
          else if (getDraftId) query.set("draftId", getDraftId());
          if (sourceReviewId) query.set("sourceReviewId", sourceReviewId);
          const meta = await request(
            `/members/${candidateUserId}/resume-review/audio?${query}`,
            {
              userID,
              method: "POST",
              body: blob,
              contentType: rawType,
            },
          );
          if (mountedRef.current) onUploaded?.(meta);
        } catch (err) {
          setError(err?.message || "Could not upload voice note.");
        } finally {
          setUploading(false);
        }
      };

      recorder.start();
      setRecording(true);
      timerRef.current = setInterval(() => {
        setElapsedMs(Date.now() - startTimeRef.current);
      }, 250);
    } catch (err) {
      streamRef.current?.getTracks?.().forEach((t) => t.stop());
      setError(err?.message || "Microphone access was denied.");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!recording ? (
        <button
          type="button"
          className="csc-rr-btn"
          style={{ height: 28, fontSize: "0.75rem" }}
          onClick={startRecording}
          disabled={disabled || uploading}
        >
          <FontAwesomeIcon icon={faMicrophone} />
          {uploading ? "Uploading…" : "Record voice note"}
        </button>
      ) : (
        <button
          type="button"
          className="csc-rr-btn is-danger"
          style={{ height: 28, fontSize: "0.75rem" }}
          onClick={stopRecording}
        >
          <FontAwesomeIcon icon={faStop} />
          Stop ({formatSeconds(elapsedMs, true)})
        </button>
      )}
      {error && (
        <span className="text-xs" style={{ color: "var(--rr-danger)" }}>
          {error}
        </span>
      )}
    </div>
  );
}
