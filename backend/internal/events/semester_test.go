package events

import (
	"errors"
	"testing"
	"time"
)

func TestSemesterFollowsNewYorkMidnight(t *testing.T) {
	boundary := time.Date(2027, 7, 1, 4, 0, 0, 0, time.UTC)
	if got := semesterStart(boundary.Add(-time.Second)).Format(dateLayout); got != "2027-01-01" {
		t.Fatalf("before midnight: %s", got)
	}
	if got := semesterStart(boundary).Format(dateLayout); got != "2027-07-01" {
		t.Fatalf("at midnight: %s", got)
	}
}

func TestDraftPlacementValidation(t *testing.T) {
	for _, test := range []struct {
		name  string
		given DraftPlacement
		want  DraftPlacement
	}{
		{"idea", DraftPlacement{Semester: "2027-01-01"}, DraftPlacement{Semester: "2027-01-01"}},
		{"partial first week", DraftPlacement{Semester: "2027-01-01", Week: "2027-01-01"}, DraftPlacement{Semester: "2027-01-01", Week: "2027-01-01"}},
		{"jumps to fall", DraftPlacement{Semester: "2027-01-01", Date: "2027-07-01"}, DraftPlacement{Semester: "2027-07-01", Date: "2027-07-01"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			food := "  Pizza  "
			input := Input{Title: "Workshop", Draft: true, Placement: &test.given, Food: &food}
			if err := input.Validate(); err != nil || *input.Placement != test.want || *input.Food != "Pizza" {
				t.Fatalf("unexpected planning values: %+v, %v", input.Placement, err)
			}
		})
	}
	for _, placement := range []DraftPlacement{
		{Semester: "2027-01-02"},
		{Semester: "2027-01-01", Week: "2027-07-05"},
		{Semester: "2027-01-01", Week: "2027-01-05"},
		{Date: "2027-02-29"},
		{Week: "2027-01-04", Date: "2027-01-06"},
	} {
		input := Input{Title: "Workshop", Draft: true, Placement: &placement}
		if err := input.Validate(); !errors.Is(err, ErrPlanning) {
			t.Errorf("invalid placement accepted: %+v (%v)", placement, err)
		}
	}
	input := Input{Title: "Workshop", Draft: true, Start: "2027-07-01T18:00", Placement: &DraftPlacement{Semester: "2027-01-01"}}
	if err := input.Validate(); err != nil || *input.Placement != (DraftPlacement{}) {
		t.Fatalf("scheduled draft retained tentative placement: %+v, %v", input.Placement, err)
	}
}
