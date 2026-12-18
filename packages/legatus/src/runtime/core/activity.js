/** Activity metadata is supplied by producers; legacy payloads keep useful fallbacks. */
export function activityKind(item) {
  const d = item?.data || {};
  const type = String(item?.event_type || d.event_type || d.eventType || d.activityType || "").toLowerCase();
  const source = String(item?.source || d.source || "").trim().toLowerCase();
  const category = String(d.category || item?.category || "").trim().toLowerCase();
  // The first Astro maintenance notice shipped before the category field.
  if (category === "system" || source === "system" || /^system(?:[._:-]|$)/.test(type) ||
      type === "astro.ziwei.star_placement_fixed") return "system";
  const hint = [type, item?.source, d.source, d.category].filter(Boolean).join(" ").toLowerCase();
  if (/library|reus|remix|duplicat|clon|content\.used/.test(hint)) return "library";
  if (/homework|attempt|submitted|completed|quiz\.started|quiz\.played|assignment\.progress/.test(hint)) return "learning";
  if (d.assignmentId || d.assignment_id || d.sessionCount != null || d.completedCount != null) return "learning";
  return "updates";
}

export const activityLabel = { learning: "groupLearning", library: "groupLibrary", updates: "groupUpdates", system: "groupSystem" };
