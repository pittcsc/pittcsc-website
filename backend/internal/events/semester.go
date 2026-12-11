package events

import (
	"context"
	"errors"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const dateLayout = "2006-01-02"

var ErrPlanning = errors.New("invalid event planning fields")

type DraftPlacement struct {
	Semester string `json:"semester,omitempty"`
	Week     string `json:"week,omitempty"`
	Date     string `json:"date,omitempty"`
}

func planningDate(value string) (time.Time, error) {
	day, err := time.ParseInLocation(dateLayout, value, newYork)
	if err != nil || day.Format(dateLayout) != value || day.Year() < 2000 || day.Year() > 2100 {
		return time.Time{}, ErrPlanning
	}
	return day, nil
}

func semesterStart(day time.Time) time.Time {
	day = day.In(newYork)
	month := time.January
	if day.Month() >= time.July {
		month = time.July
	}
	return time.Date(day.Year(), month, 1, 0, 0, 0, 0, newYork)
}

func (input *Input) validatePlanning() error {
	for _, note := range []**string{&input.Food, &input.Speakers} {
		if *note == nil {
			continue
		}
		value := strings.TrimSpace(**note)
		if !utf8.ValidString(value) || utf8.RuneCountInString(value) > 500 ||
			strings.ContainsFunc(value, unicode.IsControl) {
			return ErrPlanning
		}
		*note = &value
	}
	if !input.Draft || !input.StartsAt.IsZero() || !input.EndsAt.IsZero() {
		// Once a timestamp exists, the planner uses it instead of a tentative placement.
		input.Placement = &DraftPlacement{}
		return nil
	}
	if input.Placement == nil || *input.Placement == (DraftPlacement{}) {
		return nil
	}
	placement := *input.Placement
	if placement.Date != "" {
		day, err := planningDate(placement.Date)
		if err != nil || placement.Week != "" {
			return ErrPlanning
		}
		placement.Semester = semesterStart(day).Format(dateLayout)
	} else {
		start, err := planningDate(placement.Semester)
		if err != nil || !start.Equal(semesterStart(start)) {
			return ErrPlanning
		}
		if placement.Week != "" {
			week, err := planningDate(placement.Week)
			if err != nil || week.Before(start) || !week.Before(start.AddDate(0, 6, 0)) ||
				(!week.Equal(start) && week.Weekday() != time.Monday) {
				return ErrPlanning
			}
		}
	}
	input.Placement = &placement
	return nil
}

type SemesterEvents struct {
	Semester string  `json:"semester"`
	Events   []Event `json:"events"`
}

func (s Store) ListSemester(ctx context.Context, semester, filter string) (SemesterEvents, error) {
	current := semesterStart(time.Now())
	start := current
	if semester != "" {
		var err error
		start, err = planningDate(semester)
		if err != nil || !start.Equal(semesterStart(start)) {
			return SemesterEvents{}, ErrPlanning
		}
	}
	if filter == "" {
		filter = "all"
	}
	switch filter {
	case "all", "drafts", "cancelled", "past", "upcoming":
	default:
		return SemesterEvents{}, ErrInvalid
	}

	// An end-only legacy draft still has a meaningful day. Unassigned drafts
	// follow the current semester until staff explicitly place them.
	rows, err := s.DB.Query(ctx, `select `+columns+` from csc.events
		where (
		  (coalesce(starts_at, ends_at) >= $1 and coalesce(starts_at, ends_at) < $2)
		  or (starts_at is null and ends_at is null and status = 'draft'
		     and (draft_semester = $3::text::date or (draft_semester is null and $4)))
		) and (
		  ($5 = 'all' and status <> 'cancelled')
		  or ($5 = 'drafts' and status = 'draft')
		  or ($5 = 'cancelled' and status = 'cancelled')
		  or ($5 = 'upcoming' and status = 'active' and ends_at >= now())
		  or ($5 = 'past' and status = 'active' and ends_at < now())
		)
		order by coalesce(starts_at, ends_at), lower(title), id`,
		start, start.AddDate(0, 6, 0), start.Format(dateLayout), start.Equal(current), filter)
	if err != nil {
		return SemesterEvents{}, err
	}
	defer rows.Close()
	result := SemesterEvents{Semester: start.Format(dateLayout), Events: []Event{}}
	for rows.Next() {
		event, err := scanEvent(rows)
		if err != nil {
			return SemesterEvents{}, err
		}
		result.Events = append(result.Events, event)
	}
	return result, rows.Err()
}
