"use client";

import { useEffect, useState } from "react";

type Cue = { timing: string; text: string; start: number };

function parseTrack(track: string): Cue[] {
  const blocks = track.trim().replaceAll("\r\n", "\n").split(/\n\n+/);
  if (blocks.shift()?.trim() !== "WEBVTT") throw new Error("Unsupported subtitle format.");
  return blocks.map((block) => {
    const [timing, ...lines] = block.split("\n");
    const match = /^(\d+):(\d{2}):(\d{2}\.\d{3}) --> /.exec(timing);
    if (!match || lines.length === 0) throw new Error("Unsupported subtitle cue.");
    const decoder = document.createElement("textarea");
    decoder.innerHTML = lines.join("\n");
    return { timing, text: decoder.value, start: Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) };
  });
}

export function Transcript({ videoId, trackURL, onSeek, onSaved }: {
  videoId: string;
  trackURL: string;
  onSeek: (seconds: number) => void;
  onSaved: () => void;
}) {
  const [cues, setCues] = useState<Cue[]>([]);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(trackURL, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Could not load transcript.");
        const parsed = parseTrack(await response.text());
        setCues(parsed);
        setRevision(Number(response.headers.get("X-Transcript-Revision") ?? "0"));
        setDirty(false);
        setError(null);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Could not load transcript.");
      }
    }
    void load();
    return () => controller.abort();
  }, [trackURL, reload]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/backend/api/v1/videos/${encodeURIComponent(videoId)}/subtitles/transcript`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, texts: cues.map((cue) => cue.text) }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error?.message ?? "Could not save transcript.");
      }
      const result = await response.json() as { revision: number };
      setRevision(result.revision);
      setDirty(false);
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save transcript.");
    } finally {
      setSaving(false);
    }
  }

  const normalizedQuery = query.trim().toLocaleLowerCase("vi");
  const visible = cues.map((cue, index) => ({ cue, index })).filter(({ cue }) => cue.text.toLocaleLowerCase("vi").includes(normalizedQuery));
  return (
    <section className="transcript" aria-labelledby="transcript-heading">
      <div className="transcript-heading">
        <h2 id="transcript-heading">Transcript</h2>
        {!editing && cues.length > 0 ? <button type="button" className="button button-secondary" onClick={() => setEditing(true)}>Edit transcript</button> : null}
      </div>
      <div className="field"><label htmlFor="transcript-search">Search transcript</label><input id="transcript-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      {error ? <p className="alert alert-error" role="alert">{error}</p> : null}
      <p className="muted" aria-live="polite">{visible.length} of {cues.length} segments</p>
      <div className="transcript-list">
        {visible.map(({ cue, index }) => <div className="transcript-cue" key={index}>
          <button type="button" className="text-link transcript-time" onClick={() => onSeek(cue.start)}>{cue.timing.split(" --> ")[0]}</button>
          {editing ? <input aria-label={`Text at ${cue.timing.split(" --> ")[0]}`} value={cue.text} onChange={(event) => { const text = event.target.value; setCues((current) => current.map((item, i) => i === index ? { ...item, text } : item)); setDirty(true); }} /> : <span>{cue.text}</span>}
        </div>)}
      </div>
      {editing ? <div className="transcript-actions"><button type="button" className="button" disabled={!dirty || saving || cues.some((cue) => !cue.text.trim())} onClick={() => void save()}>{saving ? "Saving…" : "Save changes"}</button><button type="button" className="button button-secondary" disabled={saving} onClick={() => { if (!dirty || window.confirm("Discard unsaved transcript changes?")) { setEditing(false); setReload((value) => value + 1); } }}>Cancel</button></div> : null}
      {error && !editing ? <button className="button button-secondary" type="button" onClick={() => setReload((value) => value + 1)}>Reload transcript</button> : null}
    </section>
  );
}
