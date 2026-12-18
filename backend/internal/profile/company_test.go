package profile

import (
	"errors"
	"strings"
	"testing"
)

func TestCompanyInputValidation(t *testing.T) {
	input := Input{CurrentCompany: ptr("  Example   Company  "), CreateCompany: true}
	if err := input.Validate(); err != nil || *input.CurrentCompany != "Example Company" {
		t.Fatalf("company name was not normalized: %v", err)
	}
	for _, input := range []Input{
		{CurrentCompanyID: ptr("bad")},
		{CurrentCompanyID: ptr("11111111-1111-4111-8111-111111111111"), CreateCompany: true},
		{CreateCompany: true},
		{CurrentCompany: ptr("…"), CreateCompany: true},
	} {
		if err := input.Validate(); !errors.Is(err, ErrInvalidCompany) {
			t.Fatalf("invalid company accepted: %v", err)
		}
	}
	for _, search := range []string{"bad\nname", strings.Repeat("é", 161)} {
		if _, err := companyText(search); !errors.Is(err, ErrInvalidCompany) {
			t.Fatalf("invalid search accepted: %v", err)
		}
	}
}
