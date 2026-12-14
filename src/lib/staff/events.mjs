export const EVENT_TIMEZONE = "America/New_York";

export const eventFilters = [
  ["all", "All"],
  ["upcoming", "Upcoming"],
  ["past", "Past"],
  ["drafts", "Drafts"],
  ["cancelled", "Cancelled"],
];

export function eventPath(id, action = "") {
  return `/staff/events/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;
}

export function localEventTime(value) {
  if (!value) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: EVENT_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(value))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function eventForm(record) {
  return {
    title: record?.title || "",
    location: record ? record.location || "" : "5317 Sennott Sq.",
    description: record?.description || "",
    ...(record ? {} : { date: "" }),
    start: record ? localEventTime(record.startsAt) : "20:00",
    end: record ? localEventTime(record.endsAt) : "21:00",
    food: record?.food || "",
    speakers: record?.speakers || "",
    placement: {
      semester: record?.placement?.semester || "",
      week: record?.placement?.week || "",
      date: record?.placement?.date || "",
    },
    foundryEvent: Boolean(record?.foundryEvent),
    version: record?.version || 0,
  };
}

export function eventSaveFields(form) {
  const { date, ...fields } = form;
  if (date === undefined) return fields;

  return {
    ...fields,
    start: date && fields.start ? `${date}T${fields.start}` : "",
    end: date && fields.end ? `${date}T${fields.end}` : "",
    placement: date ? { date } : fields.placement,
  };
}

export function eventTemplateFields(event) {
  return {
    title: event.title,
    location: event.location,
    description: event.description,
    foundryEvent: event.foundryEvent,
  };
}

export function templateReplacesEdits(form, template) {
  const initial = eventForm();
  return Object.entries(template).some(
    ([field, value]) => form[field] !== initial[field] && form[field] !== value,
  );
}

export function formatEventTime(value) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: EVENT_TIMEZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function eventSchedule({ startsAt, endsAt }) {
  if (startsAt && endsAt)
    return `${formatEventTime(startsAt)} – ${formatEventTime(endsAt)}`;
  if (startsAt) return `Starts ${formatEventTime(startsAt)}`;
  if (endsAt) return `Ends ${formatEventTime(endsAt)}`;
  return "Date and time unset";
}

export function syncLabel(record) {
  if (record.syncStatus === "not_published") return "Unpublished";
  if (record.syncStatus === "synced")
    return record.status === "cancelled"
      ? "Removed from calendar"
      : "Synced to calendar";
  if (record.syncStatus === "disabled") return "Calendar not connected";
  if (record.syncStatus === "failed")
    return record.status === "cancelled"
      ? "Calendar removal failed"
      : "Calendar sync failed";
  return record.status === "cancelled"
    ? "Calendar removal pending"
    : "Calendar sync pending";
}

export function syncMessage(record) {
  if (record.syncStatus === "synced") return "";
  if (record.syncError) return record.syncError;
  return record.status === "cancelled"
    ? "This event is cancelled, but its calendar removal is unconfirmed. It may still be publicly visible. Retry removal."
    : "Saved in the CRM. Calendar sync is unconfirmed; use Sync to Calendar to try again.";
}

export function calendarLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (url.hostname === "calendar.google.com" ||
        (url.hostname === "www.google.com" &&
          url.pathname.startsWith("/calendar/")))
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export const auditLabels = {
  created: "Created event",
  updated: "Updated event",
  draft_created: "Created draft",
  draft_updated: "Updated draft",
  published: "Published event",
  cancelled: "Cancelled event",
  sync_succeeded: "Calendar sync completed",
  sync_failed: "Calendar sync failed",
  sync_disabled: "Calendar not connected",
};
