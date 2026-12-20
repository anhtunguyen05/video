package domain

import (
	"testing"
	"time"
)

func TestNewVideoValidatesTitle(t *testing.T) {
	now := time.Date(2026, 9, 23, 0, 0, 0, 0, time.UTC)
	if _, err := NewVideo("video-id", "owner-id", "   ", nil, now); err == nil {
		t.Fatal("expected empty title to be rejected")
	}

	video, err := NewVideo("video-id", "owner-id", "  Summer Trip  ", nil, now)
	if err != nil {
		t.Fatalf("NewVideo() error = %v", err)
	}
	if video.Title != "Summer Trip" {
		t.Fatalf("Title = %q, want trimmed title", video.Title)
	}
	if video.Status != StatusCreated || video.ProcessingVersion != 1 {
		t.Fatalf("unexpected initial state: %#v", video)
	}
}

func TestVideoDeleteTransition(t *testing.T) {
	now := time.Date(2026, 9, 23, 0, 0, 0, 0, time.UTC)
	video, err := NewVideo("video-id", "owner-id", "Summer Trip", nil, now)
	if err != nil {
		t.Fatal(err)
	}
	deletedAt := now.Add(time.Minute)
	if err := video.Delete(deletedAt); err != nil {
		t.Fatalf("Delete() error = %v", err)
	}
	if video.Status != StatusDeleted || video.DeletedAt == nil || !video.DeletedAt.Equal(deletedAt) {
		t.Fatalf("unexpected deleted state: %#v", video)
	}
	if err := video.Delete(deletedAt.Add(time.Minute)); err != ErrInvalidState {
		t.Fatalf("second Delete() error = %v, want ErrInvalidState", err)
	}
}

func TestVideoRename(t *testing.T) {
	now := time.Date(2026, 9, 23, 0, 0, 0, 0, time.UTC)
	video, err := NewVideo("video-id", "owner-id", "Summer Trip", nil, now)
	if err != nil {
		t.Fatal(err)
	}
	renamedAt := now.Add(time.Minute)
	if err := video.Rename("  Autumn Trip  ", renamedAt); err != nil {
		t.Fatalf("Rename() error = %v", err)
	}
	if video.Title != "Autumn Trip" || !video.UpdatedAt.Equal(renamedAt) {
		t.Fatalf("unexpected renamed state: %#v", video)
	}
	if err := video.Rename("   ", renamedAt); err == nil {
		t.Fatal("expected empty title to be rejected")
	}
	if err := video.Delete(renamedAt.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := video.Rename("After Delete", renamedAt.Add(2*time.Minute)); err != ErrInvalidState {
		t.Fatalf("Rename() on deleted video error = %v, want ErrInvalidState", err)
	}
}

func TestParseFilterStatus(t *testing.T) {
	status, err := ParseFilterStatus(" ready ")
	if err != nil || status != StatusReady {
		t.Fatalf("ParseFilterStatus(ready) = (%q, %v), want (%q, nil)", status, err, StatusReady)
	}
	for _, invalid := range []string{"", "DELETED", "UNKNOWN"} {
		if _, err := ParseFilterStatus(invalid); err == nil {
			t.Fatalf("expected ParseFilterStatus(%q) to fail", invalid)
		}
	}
}
