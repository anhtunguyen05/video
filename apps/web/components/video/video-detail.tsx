"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { deleteVideo, getPlayback, getSubtitles, getVideo, updateVideo } from "@/lib/api/client";
import type { SubtitleStatus, Video } from "@/types/video";
import { HlsPlayer } from "@/components/video/hls-player";
import { Transcript } from "@/components/video/transcript";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function formatDuration(durationMs: number | null): string {
  if (durationMs === null) return "Pending";
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function formatBytes(value: number | null): string {
  if (value === null) return "Pending";
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MiB`;
}

const processingStatuses = new Set<Video["status"]>(["UPLOADED", "QUEUED", "PROCESSING"]);

export function VideoDetail({ videoId }: { videoId: string }) {
  const [video, setVideo] = useState<Video | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);
  const [playbackURL, setPlaybackURL] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [subtitleStatus, setSubtitleStatus] = useState<SubtitleStatus | null>(null);
  const [subtitleURL, setSubtitleURL] = useState<string | undefined>();
  const [transcriptVersion, setTranscriptVersion] = useState(0);
  const [seek, setSeek] = useState<{ time: number; id: number }>();

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    async function load() {
      try {
        const response = await getVideo(videoId);
        if (!active) return;
        setVideo(response.data);
        setLoading(false);
        if (processingStatuses.has(response.data.status) && attempts < 30) {
          attempts += 1;
          timer = setTimeout(() => void load(), 1000);
        }
      } catch (loadError: unknown) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load video.");
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [videoId]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const result = await getSubtitles(videoId);
        if (!active) return;
        setSubtitleStatus(result.data.status);
        setSubtitleURL(result.data.track_url ? "/api/backend" + result.data.track_url : undefined);
        if (result.data.status === "PENDING" || result.data.status === "PROCESSING") timer = setTimeout(() => void load(), 5000);
      } catch {
        if (active) timer = setTimeout(() => void load(), 10000);
      }
    }
    void load();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [videoId]);

  async function refreshPlayback() {
    setPlaybackError(null);
    try {
      const playback = await getPlayback(videoId);
      setPlaybackURL(playback.data.url);
    } catch (loadError: unknown) {
      setPlaybackURL(null);
      setPlaybackError(loadError instanceof Error ? loadError.message : "Unable to load playback.");
    }
  }

  useEffect(() => {
    if (video?.status !== "READY") return;
    let active = true;
    getPlayback(videoId).then((playback) => {
      if (active) setPlaybackURL(playback.data.url);
    }).catch((loadError: unknown) => {
      if (!active) return;
      setPlaybackError(loadError instanceof Error ? loadError.message : "Unable to load playback.");
    });
    return () => { active = false; };
  }, [video?.status, videoId]);

  async function handleSaveTitle(event: FormEvent) {
    event.preventDefault();
    if (!video) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setError("Title cannot be empty.");
      return;
    }
    setSavingTitle(true);
    setError(null);
    try {
      const updated = await updateVideo(video.id, { title: trimmed });
      setVideo(updated.data);
      setEditingTitle(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to update video title.");
    } finally {
      setSavingTitle(false);
    }
  }

  async function handleDelete() {
    if (!video || !window.confirm(`Delete “${video.title}”?`)) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteVideo(video.id);
      setVideo({ ...video, status: "DELETED" });
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Unable to delete video.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="page-stack" aria-labelledby="video-detail-heading">
      <Link className="text-link" href="/videos">← Back to videos</Link>
      {loading ? <p className="panel muted" aria-live="polite">Loading video…</p> : null}
      {error ? <p className="alert alert-error" role="alert">{error}</p> : null}
      {!loading && video ? (
        <div className="panel detail-card">
          <div className="page-heading">
            <div className="title-block">
              <p className="eyebrow">Video resource</p>
              {editingTitle ? (
                <form className="title-edit-form" onSubmit={(event) => void handleSaveTitle(event)}>
                  <label className="sr-only" htmlFor="edit-video-title">Video title</label>
                  <input
                    id="edit-video-title"
                    type="text"
                    maxLength={255}
                    value={titleDraft}
                    onChange={(event) => setTitleDraft(event.target.value)}
                    disabled={savingTitle}
                    autoFocus
                  />
                  <div className="title-edit-actions">
                    <button className="button button-primary" type="submit" disabled={savingTitle}>
                      {savingTitle ? "Saving…" : "Save"}
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      disabled={savingTitle}
                      onClick={() => {
                        setEditingTitle(false);
                        setError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div className="title-row">
                  <h1 id="video-detail-heading">{video.title}</h1>
                  {video.status !== "DELETED" ? (
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => {
                        setTitleDraft(video.title);
                        setEditingTitle(true);
                        setError(null);
                      }}
                    >
                      Edit title
                    </button>
                  ) : null}
                </div>
              )}
            </div>
            <span className={`status status-${video.status.toLowerCase()}`}>{video.status}</span>
          </div>
          {video.thumbnail ? (
            <figure className="thumbnail-card">
              <img className="thumbnail-image" src={video.thumbnail.url} alt={`Thumbnail for ${video.title}`} />
              <figcaption>Generated thumbnail</figcaption>
            </figure>
          ) : (
            <div className="thumbnail-placeholder" aria-live="polite">Thumbnail pending</div>
          )}
          {video.status === "READY" ? (
            <section className="rendition-section" aria-labelledby="playback-heading">
              <h2 id="playback-heading">HLS playback</h2>
              {playbackError ? <p className="alert alert-error" role="alert">{playbackError}</p> : null}
              {playbackURL ? <HlsPlayer src={playbackURL} subtitleSrc={subtitleURL ? `${subtitleURL}?revision=${transcriptVersion}` : undefined} seek={seek} onRefresh={() => void refreshPlayback()} /> : !playbackError ? <p className="muted" aria-live="polite">Preparing playback…</p> : null}
            </section>
          ) : null}
          {subtitleStatus && subtitleStatus !== "NOT_REQUESTED" ? <p className="muted" aria-live="polite">AI Vietnamese subtitles: {subtitleStatus.replace("_", " ")}. {subtitleStatus === "READY" ? "Generated captions may contain mistakes." : ""}</p> : null}
          {subtitleURL ? <Transcript videoId={videoId} trackURL={subtitleURL} onSaved={() => setTranscriptVersion((version) => version + 1)} onSeek={(time) => setSeek({ time, id: Date.now() })} /> : null}
          {video.renditions.length > 0 ? (
            <section className="rendition-section" aria-labelledby="renditions-heading">
              <h2 id="renditions-heading">MP4 renditions</h2>
              <div className="rendition-list">
                {video.renditions.map((rendition) => (
                  <article className="rendition-card" key={rendition.name}>
                    <div className="rendition-heading">
                      <div><h3>{rendition.name}</h3><p>{rendition.width} × {rendition.height} · {rendition.codec}</p></div>
                      <span className={`status status-${rendition.status.toLowerCase()}`}>{rendition.status}</span>
                    </div>
                    {rendition.status === "READY" && rendition.url ? (
                      <>
                        <a className="text-link" href={rendition.url} download>Download {rendition.name} MP4</a>
                      </>
                    ) : <p className="muted">Rendition is not available yet.</p>}
                  </article>
                ))}
              </div>
            </section>
          ) : null}
          <dl className="metadata-grid">
            <div><dt>Original filename</dt><dd>{video.original_filename ?? "Not provided"}</dd></div>
            <div><dt>Created</dt><dd>{formatDate(video.created_at)}</dd></div>
            <div><dt>Updated</dt><dd>{formatDate(video.updated_at)}</dd></div>
            <div><dt>Processing version</dt><dd>{video.processing_version}</dd></div>
            <div><dt>Video ID</dt><dd className="breakable">{video.id}</dd></div>
            <div><dt>Duration</dt><dd>{formatDuration(video.metadata?.duration_ms ?? null)}</dd></div>
            <div><dt>Resolution</dt><dd>{video.metadata?.width && video.metadata?.height ? `${video.metadata.width} × ${video.metadata.height}` : "Pending"}</dd></div>
            <div><dt>Codec</dt><dd>{video.metadata?.codec ?? "Pending"}</dd></div>
            <div><dt>Container</dt><dd>{video.metadata?.container ?? "Pending"}</dd></div>
            <div><dt>Frame rate</dt><dd>{video.metadata?.frame_rate ? `${video.metadata.frame_rate.toFixed(2)} fps` : "Pending"}</dd></div>
            <div><dt>Source size</dt><dd>{formatBytes(video.metadata?.source_size_bytes ?? null)}</dd></div>
          </dl>
          {video.failure ? <p className="alert alert-error" role="alert">{video.failure.code}: {video.failure.message}</p> : null}
          {video.status === "CREATED" ? <button className="button button-danger" type="button" disabled={deleting} onClick={() => void handleDelete()}>{deleting ? "Deleting…" : "Delete video"}</button> : null}
        </div>
      ) : null}
    </section>
  );
}
