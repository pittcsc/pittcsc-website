package profile

import "testing"

func TestParseDirectorySearch(t *testing.T) {
	search, err := ParseDirectorySearch("  Ada \t Lovelace  ", "  pNc  Bank ", "1", "2")
	if err != nil || search.Name != "Ada Lovelace" || search.Company != "pNc Bank" || !search.Alumni || search.Page != 2 {
		t.Fatalf("unexpected parsed search: %+v %v", search, err)
	}
	for _, input := range [][4]string{{"Ada", "", "", "0"}, {"Ada", "", "", "nope"}, {"Ada", "", "", "10001"}, {"x\x00y", "", "", "1"}, {"Ada", "x\n", "", "1"}, {"Ada", "", "true", "1"}} {
		if _, err := ParseDirectorySearch(input[0], input[1], input[2], input[3]); err != ErrInvalidSearch {
			t.Fatalf("accepted invalid search %+v", input)
		}
	}
	withResume, err := ParseDirectorySearchFilters("Ada", "", "", "1", "1", "", "")
	if err != nil || !withResume.HasResume {
		t.Fatalf("unexpected parsed hasResume search: %+v %v", withResume, err)
	}
	if _, err := ParseDirectorySearchFilters("Ada", "", "", "true", "1", "", ""); err != ErrInvalidSearch {
		t.Fatalf("accepted invalid hasResume filter")
	}
	byClass, err := ParseDirectorySearchFilters("", "", "", "", "1", "1", "class")
	if err != nil || !byClass.Student || byClass.Sort != "class" {
		t.Fatalf("unexpected class search: %+v %v", byClass, err)
	}
	for _, input := range [][2]string{{"1", "1"}, {"", "year"}, {"yes", ""}} {
		if _, err := ParseDirectorySearchFilters("", "", input[0], "", "1", input[0], input[1]); err != ErrInvalidSearch {
			t.Fatalf("accepted invalid class filter %+v", input)
		}
	}
}
