import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import {
  currentSemester,
  eventSemester,
  semesterLabel,
  shiftSemester,
} from "../../src/lib/staff/semesters.mjs";

const require = createRequire(import.meta.url);
const gatsbyRequire = createRequire(require.resolve("gatsby/package.json"));
const { transformFileSync } = gatsbyRequire("@babel/core");

function loadComponent(name, overrides = {}) {
  const path = require.resolve(`../../src/components/${name}.js`);
  const { code } = transformFileSync(path, {
    babelrc: false,
    configFile: false,
    presets: [gatsbyRequire.resolve("@babel/preset-react")],
    plugins: [
      gatsbyRequire.resolve("@babel/plugin-transform-modules-commonjs"),
    ],
  });
  const module = { exports: {} };
  const load = createRequire(path);
  new Function("require", "module", "exports", code)(
    (name) => (Object.hasOwn(overrides, name) ? overrides[name] : load(name)),
    module,
    module.exports,
  );
  return module.exports.default;
}

const SemesterPlanner = loadComponent("staff/events/SemesterPlanner");
const Events = loadComponent("staff/events/Events", {
  "./EventTemplatePicker": loadComponent("staff/events/EventTemplatePicker", {
    "../../auth/Pagination": loadComponent("auth/Pagination"),
  }),
  "./DraftSchedule": loadComponent("staff/events/DraftSchedule"),
  "./SemesterPlanner": SemesterPlanner,
  "./EventAttendance": () =>
    React.createElement("h2", null, "Attendance tools"),
  "./EventExpenses": () => React.createElement("h2", null, "Spending tools"),
  "../../member/MemberLink": ({ children }) => children,
  "../StaffBreadcrumb": ({ children }) => children,
  "../../../styles/staff/events.scss": {},
});

const button = (view, label) =>
  view.root.findAllByType("button").find((node) => node.children[0] === label);
const click = (view, label) =>
  act(async () => button(view, label).props.onClick());
const result = (view, title) =>
  view.root
    .findAllByType("button")
    .find((node) =>
      node.findAllByType("strong").some((label) => label.children[0] === title),
    );
const input = (view, field) => view.root.findByProps({ id: `event-${field}` });
const enter = (view, field, value) =>
  act(async () => input(view, field).props.onChange({ target: { value } }));
const submit = (view, label) =>
  act(async () =>
    view.root.findByType("form").props.onSubmit({
      preventDefault() {},
      nativeEvent: { submitter: button(view, label).props },
    }),
  );

test("the semester table has one continuous list without week separator rows", async (t) => {
  const events = [
    { id: "ideas", title: "Unscheduled idea", status: "draft" },
    { id: "late", title: "November talk", placement: { date: "2027-11-12" } },
    {
      id: "early",
      title: "August workshop",
      placement: { week: "2027-08-02" },
    },
  ];
  let view;
  await act(async () => {
    view = create(
      React.createElement(SemesterPlanner, {
        semester: "2027-07-01",
        filter: "all",
        events,
      }),
    );
  });
  t.after(() => act(() => view.unmount()));
  const rows = view.root.findByType("tbody").findAllByType("tr");
  assert.deepEqual(
    rows.map((row) => row.findByType("button").children[0]),
    ["August workshop", "November talk", "Unscheduled idea"],
  );
  const targetDate = rows[0].findAllByType("td")[0];
  assert.equal(targetDate.children[0], "Week of");
  assert.equal(targetDate.findByType("time").props.dateTime, "2027-08-02");
  assert.equal(rows[2].findAllByType("td")[0].children[0], "Unscheduled");
});

test("the semester planner shows when a cancelled event's calendar removal is unconfirmed", async (t) => {
  const events = [
    {
      id: "cancelled-disabled",
      title: "Cancelled workshop",
      status: "cancelled",
      syncStatus: "disabled",
    },
    {
      id: "active-disabled",
      title: "Published workshop",
      status: "active",
      syncStatus: "disabled",
    },
    {
      id: "cancelled-pending",
      title: "Cancelled talk",
      status: "cancelled",
      syncStatus: "pending",
    },
    {
      id: "cancelled-failed",
      title: "Cancelled meetup",
      status: "cancelled",
      syncStatus: "failed",
    },
  ].map((event) => ({ ...event, startsAt: "2027-08-10T22:00:00Z" }));
  let view;
  await act(async () => {
    view = create(
      React.createElement(SemesterPlanner, {
        semester: "2027-07-01",
        filter: "all",
        events,
      }),
    );
  });
  t.after(() => act(() => view.unmount()));

  const badges = (title) =>
    view.root
      .findAllByType("tr")
      .find((row) =>
        row.findAllByType("button").some((node) => node.children[0] === title),
      )
      .findAllByType("span");
  const labels = (title) => badges(title).map((badge) => badge.children[0]);
  assert.deepEqual(labels("Cancelled workshop"), [
    "Cancelled",
    "Calendar removal not confirmed",
  ]);
  assert.match(
    badges("Cancelled workshop")[1].props.className,
    /\bcsc-events-sync-disabled\b/,
  );
  assert.deepEqual(labels("Published workshop"), []);
  assert.deepEqual(labels("Cancelled talk"), [
    "Cancelled",
    "Calendar removal pending",
  ]);
  assert.deepEqual(labels("Cancelled meetup"), [
    "Cancelled",
    "Calendar removal failed",
  ]);
});

test("staff can use a newly published template, save a draft, reopen it, and publish it", async (t) => {
  const source = {
    id: "upcoming-event",
    title: "Upcoming workshop",
    location: "Room 1",
    description: "Bring your resume.",
    foundryEvent: true,
    status: "active",
    startsAt: "2099-01-15T23:00:00Z",
    endsAt: "2099-01-16T00:00:00Z",
  };
  const draftSource = {
    id: "draft-event",
    title: "Workshop draft",
    location: "",
    description: "",
    foundryEvent: false,
    status: "draft",
  };
  const confirmations = [];
  let confirm = false;
  globalThis.window = {
    confirm(message) {
      confirmations.push(message);
      return confirm;
    },
  };
  t.after(() => delete globalThis.window);

  const writes = [];
  const searches = [];
  let saved;
  async function request(path, options) {
    if (path.includes("filter=templates")) {
      const params = new URLSearchParams(path.split("?")[1]);
      searches.push(Object.fromEntries(params));
      return {
        events: params.has("q") ? [source] : [source, draftSource],
        hasMore: params.get("page") === "1" && !params.has("q"),
      };
    }
    if (path.startsWith("/staff/events/semester?")) {
      const params = new URLSearchParams(path.split("?")[1]);
      const semester = params.get("semester");
      const visible =
        saved &&
        eventSemester(saved) === semester &&
        (params.get("filter") === "all" || saved.status === "draft");
      return { semester, events: visible ? [saved] : [] };
    }
    if (path.endsWith("/history")) return { entries: [] };
    if (options.method === "PUT") {
      const { title, location, description, foundryEvent, start, end, draft } =
        JSON.parse(options.body);
      writes.push({ path, start, end, draft });
      saved = {
        id: path.split("/").at(-1),
        title,
        location,
        description,
        foundryEvent,
        version: writes.length,
        startsAt: "2027-01-15T23:00:00Z",
        ...(end && { endsAt: "2027-01-16T00:00:00Z" }),
        status: draft ? "draft" : "active",
        syncStatus: draft ? "not_published" : "synced",
      };
      return saved;
    }
    assert.equal(path, `/staff/events/${saved.id}`);
    return saved;
  }

  let view;
  await act(async () => {
    view = create(
      React.createElement(Events, {
        identity: { id: "staff" },
        request,
        revalidate() {},
      }),
    );
  });
  t.after(() => act(() => view.unmount()));

  const semester = currentSemester();
  const semesterHeading = () => view.root.findByType("h2").children[0];
  const arrow = (label) =>
    view.root
      .findAllByType("button")
      .find((node) => node.props["aria-label"] === label);
  const clickArrow = (label) => act(async () => arrow(label).props.onClick());
  assert.equal(semesterHeading(), semesterLabel(semester));
  await clickArrow("Next semester");
  assert.equal(semesterHeading(), semesterLabel(shiftSemester(semester, 1)));
  await clickArrow("Previous semester");
  assert.equal(semesterHeading(), semesterLabel(semester));

  await click(view, "New event");
  assert.equal(input(view, "location").props.value, "5317 Sennott Sq.");
  assert.equal(input(view, "date").props.value, "");
  assert.equal(input(view, "start").props.value, "20:00");
  assert.equal(input(view, "end").props.value, "21:00");
  assert.equal(view.root.findAllByProps({ type: "date" }).length, 1);
  await enter(view, "title", "My workshop");
  await enter(view, "date", "2027-01-14");
  await enter(view, "start", "18:00");
  await enter(view, "end", "17:00");
  await submit(view, "Save event");
  assert.match(JSON.stringify(view.toJSON()), /End time must be later/);
  assert.equal(writes.length, 0);
  await click(view, "Use an event as a template");
  assert.equal(view.root.findAllByType("dialog").length, 1);
  assert.ok(
    result(view, source.title),
    "An upcoming published event is available as a template",
  );
  assert.ok(
    result(view, draftSource.title),
    "A draft is available as a template",
  );
  assert.match(JSON.stringify(view.toJSON()), /Workshop draft.*Draft/);
  assert.equal(arrow("Previous page").props.disabled, true);
  await clickArrow("Next page");
  assert.equal(searches.at(-1).page, "2");
  assert.equal(arrow("Next page").props.disabled, true);
  await clickArrow("Previous page");
  assert.equal(searches.at(-1).page, "1");
  await click(view, "Published");
  await enter(view, "template-search", " Room 1 ");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 275)));
  assert.deepEqual(searches.at(-1), {
    filter: "templates",
    page: "1",
    q: "Room 1",
    status: "active",
  });
  assert.equal(result(view, draftSource.title), undefined);
  await act(async () => result(view, source.title).props.onClick());
  assert.equal(input(view, "title").props.value, "My workshop");
  assert.match(confirmations[0], /Replace the edited event details/);
  confirm = true;
  await act(async () => result(view, source.title).props.onClick());
  assert.equal(view.root.findAllByType("dialog").length, 0);
  assert.equal(input(view, "title").props.value, source.title);
  assert.equal(input(view, "foundry").props.checked, true);
  assert.equal(input(view, "date").props.value, "2027-01-14");
  assert.equal(input(view, "start").props.value, "18:00");
  assert.equal(input(view, "end").props.value, "17:00");
  assert.equal(writes.length, 0);

  await enter(view, "date", "2027-01-15");
  await enter(view, "end", "19:00");
  await enter(view, "location", "Alternate room");
  assert.equal(button(view, "Save draft").props.formNoValidate, true);
  await submit(view, "Save draft");
  assert.deepEqual(writes[0], {
    path: `/staff/events/${saved.id}`,
    start: "2027-01-15T18:00",
    end: "2027-01-15T19:00",
    draft: true,
  });
  assert.equal(saved.location, "Alternate room");
  assert.notEqual(saved.id, source.id);
  assert.doesNotMatch(
    JSON.stringify(view.toJSON()),
    /Attendance tools|Spending tools|Sync to Calendar/,
  );
  await click(view, "Drafts");
  await click(view, source.title);
  assert.equal(input(view, "title").props.value, source.title);
  assert.equal(input(view, "end").props.value, "2027-01-15T19:00");
  await submit(view, "Save event");
  assert.equal(writes[1].draft, false);
  assert.equal(writes[1].path, writes[0].path);
  assert.match(JSON.stringify(view.toJSON()), /Event published/);
  await click(view, source.title);
  assert.match(JSON.stringify(view.toJSON()), /Attendance tools/);
  assert.match(JSON.stringify(view.toJSON()), /Spending tools/);
  assert.equal(button(view, "Save draft"), undefined);
});

test("event details reuse saved values and keep unsaved edits in the original tab", async (t) => {
  const source = {
    id: "saved-draft",
    title: "Saved workshop",
    location: "Room 3",
    description: "From the saved draft",
    foundryEvent: true,
    startsAt: `${currentSemester().slice(0, 7)}-15T23:00:00Z`,
    status: "draft",
    syncStatus: "not_published",
    version: 3,
  };
  async function request(path, options) {
    assert.equal(options.method, undefined);
    if (path.startsWith("/staff/events/semester?")) {
      return { semester: eventSemester(source), events: [source] };
    }
    if (path.endsWith("/history")) return { entries: [] };
    assert.equal(path, "/staff/events/saved-draft");
    return source;
  }
  const props = { identity: { id: "staff" }, request, revalidate() {} };
  let original, newTab;
  await act(async () => {
    original = create(React.createElement(Events, props));
  });
  t.after(() =>
    act(() => {
      original.unmount();
      newTab?.unmount();
    }),
  );
  await click(original, "Drafts");
  await click(original, source.title);
  assert.ok(button(original, "Use as template"));
  await enter(original, "title", "Edited but unsaved");
  const link = original.root.findByType("a");
  assert.equal(link.props.target, "_blank");
  assert.equal(link.props.rel, "noopener noreferrer");
  await act(async () => link.props.onClick());
  assert.match(
    JSON.stringify(original.toJSON()),
    /Your unsaved edits are still here/,
  );
  assert.equal(input(original, "title").props.value, "Edited but unsaved");

  const { search } = new URL(link.props.href, "http://localhost");
  await act(async () => {
    newTab = create(React.createElement(Events, { ...props, search }));
  });
  assert.equal(input(newTab, "title").props.value, source.title);
  assert.equal(input(newTab, "location").props.value, source.location);
  assert.equal(input(newTab, "foundry").props.checked, true);
  assert.equal(input(newTab, "date").props.value, "");
  assert.equal(input(newTab, "start").props.value, "20:00");
  assert.equal(input(newTab, "end").props.value, "21:00");

  await enter(original, "title", source.title);
  await click(original, "Use as template");
  assert.equal(input(original, "title").props.value, source.title);
  assert.equal(input(original, "date").props.value, "");
  assert.equal(input(original, "start").props.value, "20:00");
  assert.equal(button(original, "Use as template"), undefined);
});
