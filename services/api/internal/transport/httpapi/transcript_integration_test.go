package httpapi

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"video/services/api/internal/media/domain"
	platformauth "video/services/api/internal/platform/auth"
)

func TestTranscriptSaveAndConflict(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	db, err := sql.Open("pgx", url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	const owner = "00000000-0000-4000-8000-000000000001"
	const videoID = "00000000-0000-4000-8000-000000000002"
	const requestID = "00000000-0000-4000-8000-000000000003"
	_, err = db.Exec(`INSERT INTO videos (id, owner_id, title, status, processing_version) VALUES ($1,$2,'transcript test','READY',1)`, videoID, owner)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM subtitle_requests WHERE id=$1`, requestID)
		_, _ = db.Exec(`DELETE FROM videos WHERE id=$1`, videoID)
	})
	_, err = db.Exec(`INSERT INTO subtitle_requests (id,video_id,owner_id,source_version,language,status,output_object_key) VALUES ($1,$2,$3,1,'vi','READY','track')`, requestID, videoID, owner)
	if err != nil {
		t.Fatal(err)
	}
	api := &Server{db: db, videos: &fakeVideoService{video: domain.Video{ID: videoID, OwnerID: owner, ProcessingVersion: 1}}, currentUser: platformauth.StaticPrincipal{ID: owner}, subtitles: postgresSubtitleLookup{db: db}, assetReader: fakeAssetSigner{objects: map[string][]byte{"track": []byte("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOriginal\n")}}}
	mux := http.NewServeMux()
	mux.HandleFunc("PUT /api/v1/videos/{videoId}/subtitles/transcript", api.updateTranscript)
	mux.HandleFunc("GET /api/v1/videos/{videoId}/subtitles/vi.vtt", api.getSubtitleTrack)
	path := "/api/v1/videos/" + videoID + "/subtitles/"
	for _, test := range []struct {
		method, path, body string
		status             int
		contains           string
	}{
		{"PUT", path + "transcript", `{"revision":0,"texts":["Đã sửa & kiểm tra"]}`, 200, `"revision":1`},
		{"PUT", path + "transcript", `{"revision":0,"texts":["stale"]}`, 409, "TRANSCRIPT_CONFLICT"},
		{"GET", path + "vi.vtt", "", 200, "Đã sửa &amp; kiểm tra"},
	} {
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequest(test.method, test.path, strings.NewReader(test.body)))
		if recorder.Code != test.status || !strings.Contains(recorder.Body.String(), test.contains) {
			t.Fatalf("%s: %d %s", test.method, recorder.Code, recorder.Body.String())
		}
	}
}
