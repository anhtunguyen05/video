"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { deleteVideo, listVideos } from "@/lib/api/client";
import type { Video, VideoStatus } from "@/types/video";

const filterStatuses: Array<{ value: "" | VideoStatus; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "CREATED", label: "Created" },
  { value: "UPLOADING", label: "Uploading" },
  { value: "UPLOADED", label: "Uploaded" },
  { value: "QUEUED", label: "Queued" },
  { value: "PROCESSING", label: "Processing" },
  { value: "READY", label: "Ready" },
  { value: "FAILED", label: "Failed" },
];

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function VideoList() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | VideoStatus>("");
  const [error, setError] = useState<string | null>(null);
  const [deletingID, setDeletingID] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== debouncedQuery) {
        setLoading(true);
        setError(null);
        setDebouncedQuery(trimmed);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedQuery]);

  useEffect(() => {
    let active = true;
    void listVideos({ status: statusFilter, q: debouncedQuery })
      .then((response) => {
        if (!active) return;
        setVideos(response.data.items);
        setNextCursor(response.data.next_cursor);
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load videos.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, debouncedQuery]);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const response = await listVideos({ status: statusFilter, q: debouncedQuery, cursor: nextCursor });
      setVideos((current) => [...current, ...response.data.items]);
      setNextCursor(response.data.next_cursor);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Unable to load more videos.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleDelete(video: Video) {
    if (!window.confirm(`Delete “${video.title}”?`)) return;
    setDeletingID(video.id);
    setError(null);
    try {
      await deleteVideo(video.id);
      setVideos((current) => current.filter((item) => item.id !== video.id));
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Unable to delete video.");
    } finally {
      setDeletingID(null);
    }
  }

  const hasFilters = statusFilter !== "" || debouncedQuery !== "";

  return (
    <section className="page-stack" aria-labelledby="videos-heading">
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1 id="videos-heading">Your videos</h1>
          <p className="lede">Upload source videos directly to your private media library.</p>
        </div>
        <Link className="button button-primary" href="/videos/new">New video</Link>
      </div>
      <div className="panel library-toolbar" role="search" aria-label="Filter videos">
        <div className="toolbar-field">
          <label className="sr-only" htmlFor="video-search">Search videos</label>
          <input
            id="video-search"
            className="toolbar-search"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search by title or filename…"
          />
        </div>
        <div className="toolbar-field">
          <label className="sr-only" htmlFor="video-status-filter">Filter by status</label>
          <select
            id="video-status-filter"
            className="toolbar-select"
            value={statusFilter}
            onChange={(event) => {
              setLoading(true);
              setError(null);
              setStatusFilter(event.target.value as "" | VideoStatus);
            }}
          >
            {filterStatuses.map((option) => (
              <option key={option.label} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
        {hasFilters ? (
          <button
            className="button button-secondary"
            type="button"
            onClick={() => {
              setLoading(true);
              setError(null);
              setSearchInput("");
              setDebouncedQuery("");
              setStatusFilter("");
            }}
          >
            Clear
          </button>
        ) : null}
      </div>
      {error ? <p className="alert alert-error" role="alert">{error}</p> : null}
      {loading ? <p className="panel muted" aria-live="polite">Loading videos…</p> : null}
      {!loading && videos.length === 0 ? (
        <div className="panel empty-state">
          <h2>{hasFilters ? "No matching videos" : "No videos yet"}</h2>
          <p>{hasFilters ? "Try adjusting your search query or status filter." : "Upload your first source video to start building the processing workflow."}</p>
          {hasFilters ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                setSearchInput("");
                setDebouncedQuery("");
                setStatusFilter("");
              }}
            >
              Reset filters
            </button>
          ) : (
            <Link className="button button-secondary" href="/videos/new">Create a video</Link>
          )}
        </div>
      ) : null}
      {!loading && videos.length > 0 ? (
        <>
          <div className="panel table-wrap">
            <table>
              <thead><tr><th scope="col">Preview</th><th scope="col">Title</th><th scope="col">Status</th><th scope="col">Created</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {videos.map((video) => (
                  <tr key={video.id}>
                    <td>{video.thumbnail ? <img className="thumbnail-table-image" src={video.thumbnail.url} alt={`Thumbnail for ${video.title}`} /> : <span className="muted">Pending</span>}</td>
                    <th scope="row"><Link className="text-link" href={`/videos/${video.id}`}>{video.title}</Link></th>
                    <td><span className={`status status-${video.status.toLowerCase()}`}>{video.status}</span></td>
                    <td>{formatDate(video.created_at)}</td>
                    <td className="table-actions">
                      <Link className="text-link" href={`/videos/${video.id}`}>View</Link>
                      <button className="button-link danger-link" type="button" disabled={deletingID === video.id} onClick={() => void handleDelete(video)}>{deletingID === video.id ? "Deleting…" : "Delete"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {nextCursor ? (
            <div className="pagination-actions">
              <button className="button button-secondary" type="button" disabled={loadingMore} onClick={() => void handleLoadMore()}>
                {loadingMore ? "Loading more…" : "Load more"}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
