package httpapi

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"strconv"
	"strings"

	"video/services/api/internal/media/application"
	"video/services/api/internal/media/domain"
	"video/services/api/internal/platform/ids"
	"video/services/api/internal/platform/postgres"
)

type subtitleProjection struct {
	Status      string
	ObjectKey   sql.NullString
	EditedTrack sql.NullString
	Revision    int
}

type subtitleLookup interface {
	Get(context.Context, string, string, int) (subtitleProjection, error)
}

type postgresSubtitleLookup struct{ db postgres.DB }

func (p postgresSubtitleLookup) Get(ctx context.Context, ownerID, videoID string, sourceVersion int) (subtitleProjection, error) {
	var result subtitleProjection
	err := p.db.QueryRowContext(ctx, `SELECT s.status, s.output_object_key, s.edited_track, s.transcript_revision
		FROM subtitle_requests s JOIN videos v ON v.id = s.video_id
		WHERE s.video_id = $1 AND s.owner_id = $2 AND v.owner_id = $2
		  AND v.deleted_at IS NULL AND s.source_version = $3 AND v.processing_version = $3 AND s.language = 'vi'`,
		videoID, ownerID, sourceVersion).Scan(&result.Status, &result.ObjectKey, &result.EditedTrack, &result.Revision)
	return result, err
}

func (s *Server) ownedSubtitle(writer http.ResponseWriter, request *http.Request) (domain.Video, subtitleProjection, bool) {
	principal, err := s.currentUser.CurrentUser(request.Context())
	if err != nil {
		writeAPIError(writer, request, http.StatusUnauthorized, "UNAUTHENTICATED", "Authentication is required.")
		return domain.Video{}, subtitleProjection{}, false
	}
	videoID := request.PathValue("videoId")
	if !ids.IsUUID(videoID) {
		writeAPIError(writer, request, http.StatusNotFound, "VIDEO_NOT_FOUND", "Video was not found.")
		return domain.Video{}, subtitleProjection{}, false
	}
	video, err := s.videos.Get(request.Context(), principal.ID, videoID)
	if errors.Is(err, application.ErrNotFound) {
		writeAPIError(writer, request, http.StatusNotFound, "VIDEO_NOT_FOUND", "Video was not found.")
		return domain.Video{}, subtitleProjection{}, false
	}
	if err != nil || s.subtitles == nil {
		writeAPIError(writer, request, http.StatusServiceUnavailable, "SUBTITLES_UNAVAILABLE", "Subtitle status is unavailable.")
		return domain.Video{}, subtitleProjection{}, false
	}
	projection, err := s.subtitles.Get(request.Context(), principal.ID, videoID, video.ProcessingVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return video, subtitleProjection{Status: "NOT_REQUESTED"}, true
	}
	if err != nil {
		writeAPIError(writer, request, http.StatusServiceUnavailable, "SUBTITLES_UNAVAILABLE", "Subtitle status is unavailable.")
		return domain.Video{}, subtitleProjection{}, false
	}
	return video, projection, true
}

func (s *Server) getSubtitles(writer http.ResponseWriter, request *http.Request) {
	video, projection, ok := s.ownedSubtitle(writer, request)
	if !ok {
		return
	}
	data := map[string]any{"status": projection.Status, "language": "vi"}
	if projection.Status == "READY" && projection.ObjectKey.Valid {
		data["track_url"] = fmt.Sprintf("/api/v1/videos/%s/subtitles/vi.vtt", video.ID)
	}
	writer.Header().Set("Cache-Control", "private, no-store")
	writeJSON(writer, http.StatusOK, map[string]any{"data": data})
}

func (s *Server) getSubtitleTrack(writer http.ResponseWriter, request *http.Request) {
	_, projection, ok := s.ownedSubtitle(writer, request)
	if !ok {
		return
	}
	if projection.Status != "READY" || !projection.ObjectKey.Valid || s.assetReader == nil {
		writeAPIError(writer, request, http.StatusNotFound, "SUBTITLE_NOT_FOUND", "Subtitle track was not found.")
		return
	}
	track, err := s.readSubtitle(request.Context(), projection)
	if err != nil {
		writeAPIError(writer, request, http.StatusServiceUnavailable, "SUBTITLES_UNAVAILABLE", "Subtitle track is unavailable.")
		return
	}
	writer.Header().Set("Content-Type", "text/vtt; charset=utf-8")
	writer.Header().Set("Cache-Control", "private, no-store")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.Header().Set("X-Transcript-Revision", strconv.Itoa(projection.Revision))
	_, _ = writer.Write(track)
}

func (s *Server) readSubtitle(ctx context.Context, projection subtitleProjection) ([]byte, error) {
	if projection.EditedTrack.Valid {
		return []byte(projection.EditedTrack.String), nil
	}
	return s.assetReader.ReadAsset(ctx, projection.ObjectKey.String)
}

func (s *Server) updateTranscript(writer http.ResponseWriter, request *http.Request) {
	video, projection, ok := s.ownedSubtitle(writer, request)
	if !ok {
		return
	}
	if projection.Status != "READY" || !projection.ObjectKey.Valid || s.assetReader == nil || s.db == nil {
		writeAPIError(writer, request, http.StatusNotFound, "SUBTITLE_NOT_FOUND", "Subtitle track was not found.")
		return
	}
	var input struct {
		Revision int      `json:"revision"`
		Texts    []string `json:"texts"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(writer, request.Body, 2<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || decoder.Decode(&struct{}{}) != io.EOF || input.Revision < 0 {
		writeAPIError(writer, request, http.StatusBadRequest, "INVALID_TRANSCRIPT", "Invalid transcript request.")
		return
	}
	track, err := s.readSubtitle(request.Context(), projection)
	if err != nil {
		writeAPIError(writer, request, http.StatusServiceUnavailable, "SUBTITLES_UNAVAILABLE", "Subtitle track is unavailable.")
		return
	}
	updated, err := replaceCueTexts(string(track), input.Texts)
	if err != nil {
		writeAPIError(writer, request, http.StatusBadRequest, "INVALID_TRANSCRIPT", err.Error())
		return
	}
	result, err := s.db.ExecContext(request.Context(), `UPDATE subtitle_requests s SET edited_track=$1, transcript_revision=transcript_revision+1, updated_at=now()
		FROM videos v WHERE s.video_id=$2 AND s.video_id=v.id AND s.owner_id=$3 AND v.owner_id=$3 AND v.deleted_at IS NULL
		AND s.source_version=$4 AND v.processing_version=$4 AND s.language='vi' AND s.status='READY' AND s.transcript_revision=$5`, updated, video.ID, video.OwnerID, video.ProcessingVersion, input.Revision)
	if err != nil {
		writeAPIError(writer, request, http.StatusServiceUnavailable, "SUBTITLES_UNAVAILABLE", "Could not save transcript.")
		return
	}
	count, err := result.RowsAffected()
	if err != nil || count != 1 {
		writeAPIError(writer, request, http.StatusConflict, "TRANSCRIPT_CONFLICT", "Transcript changed. Reload it before saving.")
		return
	}
	writer.Header().Set("Cache-Control", "private, no-store")
	writeJSON(writer, http.StatusOK, map[string]any{"revision": input.Revision + 1})
}

func replaceCueTexts(track string, texts []string) (string, error) {
	blocks := strings.Split(strings.ReplaceAll(strings.TrimSpace(track), "\r\n", "\n"), "\n\n")
	if len(blocks) < 2 || strings.TrimSpace(blocks[0]) != "WEBVTT" || len(texts) != len(blocks)-1 {
		return "", fmt.Errorf("Transcript cues do not match the subtitle track.")
	}
	for i, block := range blocks[1:] {
		lines := strings.SplitN(block, "\n", 2)
		text := strings.TrimSpace(texts[i])
		if len(lines) != 2 || !strings.Contains(lines[0], " --> ") || text == "" || strings.ContainsAny(text, "\r\n") || len(text) > 4000 {
			return "", fmt.Errorf("Each cue needs a single line of text.")
		}
		blocks[i+1] = lines[0] + "\n" + html.EscapeString(text)
	}
	return strings.Join(blocks, "\n\n") + "\n", nil
}
