import test from "node:test";
import assert from "node:assert/strict";

const {
  ROLES,
  ASSIGNABLE_ROLES,
  OWNER_TABS,
  isSalonRole,
  canViewRevenue,
  canEditContent,
  canManageTeam,
  canRecordPayment,
  visibleTabs,
  canViewTab,
} = await import("../lib/roles.mjs");
const { parseOwnerTab, ownerTabHref, OWNER_TAB_SECTIONS, APPOINTMENT_FILTERS } =
  await import("../lib/owner-tabs.mjs");
const { MAX_FEATURED, toggleFeatured, moveFeatured, orderFeatured } =
  await import("../lib/featured-services.mjs");

// --- roles -----------------------------------------------------------------

test("roles: the four salon roles, owner never assignable", () => {
  assert.deepEqual(ROLES, ["owner", "manager", "receptionist", "specialist"]);
  assert.deepEqual(ASSIGNABLE_ROLES, ["manager", "receptionist", "specialist"]);
  assert.equal(isSalonRole("specialist"), true);
  assert.equal(isSalonRole("admin"), false);
  assert.equal(isSalonRole(null), false);
  assert.equal(isSalonRole(undefined), false);
});

test("roles: revenue and content editing are owner/manager only", () => {
  for (const role of ["owner", "manager"]) {
    assert.equal(canViewRevenue(role), true, role);
    assert.equal(canEditContent(role), true, role);
  }
  for (const role of ["receptionist", "specialist", null, "bogus"]) {
    assert.equal(canViewRevenue(role), false, String(role));
    assert.equal(canEditContent(role), false, String(role));
  }
});

test("roles: team management is owner-only, payments exclude specialist", () => {
  assert.equal(canManageTeam("owner"), true);
  for (const role of ["manager", "receptionist", "specialist", null]) {
    assert.equal(canManageTeam(role), false, String(role));
  }
  for (const role of ["owner", "manager", "receptionist"]) {
    assert.equal(canRecordPayment(role), true, role);
  }
  assert.equal(canRecordPayment("specialist"), false);
  assert.equal(canRecordPayment(null), false);
});

test("roles: visible tabs per role, unknown roles fail closed", () => {
  assert.deepEqual(visibleTabs("owner"), OWNER_TABS);
  assert.deepEqual(visibleTabs("manager"), OWNER_TABS);
  // Receptionist: services/team are view-only, no settings.
  assert.deepEqual(visibleTabs("receptionist"), [
    "overview",
    "appointments",
    "services",
    "team",
    "growth",
  ]);
  assert.deepEqual(visibleTabs("specialist"), [
    "overview",
    "appointments",
    "team",
    "growth",
  ]);
  assert.deepEqual(visibleTabs(null), []);
  assert.deepEqual(visibleTabs("bogus"), []);
  assert.equal(canViewTab("specialist", "settings"), false);
  assert.equal(canViewTab("specialist", "appointments"), true);
  // Returned arrays are copies.
  visibleTabs("owner").pop();
  assert.equal(visibleTabs("owner").length, OWNER_TABS.length);
});

// --- owner tabs ------------------------------------------------------------

test("owner-tabs: parses query string, URLSearchParams and plain object", () => {
  const expected = {
    tab: "services",
    section: "featured",
    filter: null,
    edit: "abc-123",
    focus: null,
  };
  assert.deepEqual(
    parseOwnerTab("?tab=services&section=featured&edit=abc-123", "owner"),
    expected,
  );
  assert.deepEqual(
    parseOwnerTab("tab=services&section=featured&edit=abc-123", "manager"),
    expected,
  );
  assert.deepEqual(
    parseOwnerTab(
      new URLSearchParams("tab=services&section=featured&edit=abc-123"),
      "owner",
    ),
    expected,
  );
  assert.deepEqual(
    parseOwnerTab({ tab: ["services"], section: "featured", edit: "abc-123" }, "owner"),
    expected,
  );
});

test("owner-tabs: unknown tab and empty input collapse to overview", () => {
  const bare = { tab: "overview", section: null, filter: null, edit: null, focus: null };
  assert.deepEqual(parseOwnerTab("", "owner"), bare);
  assert.deepEqual(parseOwnerTab(null, "owner"), bare);
  assert.deepEqual(parseOwnerTab("?tab=haxx", "owner"), bare);
  assert.deepEqual(parseOwnerTab({ tab: 42 }, "owner"), bare);
});

test("owner-tabs: forbidden tab for the role collapses to overview", () => {
  assert.equal(parseOwnerTab("?tab=settings", "specialist").tab, "overview");
  assert.equal(parseOwnerTab("?tab=settings", "receptionist").tab, "overview");
  assert.equal(parseOwnerTab("?tab=services", "specialist").tab, "overview");
  assert.equal(parseOwnerTab("?tab=services", "receptionist").tab, "services");
  assert.equal(parseOwnerTab("?tab=team&section=members", "specialist").section, "members");
  // Batch 3 sections: specialist schedule (team) and client record
  // (appointments) are deep-linkable for every role that sees the tab.
  assert.equal(parseOwnerTab("?tab=team&section=schedule", "specialist").section, "schedule");
  assert.equal(parseOwnerTab("?tab=appointments&section=clients", "specialist").section, "clients");
  assert.equal(parseOwnerTab("?tab=appointments&section=clients", "receptionist").section, "clients");
  assert.equal(parseOwnerTab("?tab=team&section=clients", "owner").section, null);
  assert.equal(parseOwnerTab("?tab=appointments&section=schedule", "owner").section, null);
  // Section/filter of a forbidden tab do not leak into overview.
  const collapsed = parseOwnerTab("?tab=services&section=featured", "specialist");
  assert.equal(collapsed.section, null);
});

test("owner-tabs: only valid section/filter/edit/focus survive", () => {
  assert.equal(parseOwnerTab("?tab=team&section=featured", "owner").section, null);
  assert.equal(parseOwnerTab("?tab=settings&section=slug", "owner").section, "slug");
  for (const filter of APPOINTMENT_FILTERS) {
    assert.equal(
      parseOwnerTab(`?tab=appointments&filter=${filter}`, "receptionist").filter,
      filter,
    );
  }
  assert.equal(parseOwnerTab("?tab=appointments&filter=bogus", "owner").filter, null);
  assert.equal(parseOwnerTab("?tab=services&filter=pending", "owner").filter, null);
  assert.equal(parseOwnerTab("?tab=team&edit=<script>", "owner").edit, null);
  assert.equal(parseOwnerTab("?tab=team&edit=a b", "owner").edit, null);
  assert.equal(parseOwnerTab(`?tab=team&focus=${"x".repeat(65)}`, "owner").focus, null);
  assert.equal(parseOwnerTab("?tab=team&focus=member_1", "owner").focus, "member_1");
  for (const [tab, sections] of Object.entries(OWNER_TAB_SECTIONS)) {
    for (const section of sections) {
      assert.equal(parseOwnerTab(`?tab=${tab}&section=${section}`, "owner").section, section);
    }
  }
});

test("owner-tabs: hrefs round-trip and drop invalid values", () => {
  assert.equal(ownerTabHref("overview"), "/owner/");
  assert.equal(ownerTabHref("bogus"), "/owner/");
  assert.equal(
    ownerTabHref("services", { section: "featured" }),
    "/owner/?tab=services&section=featured",
  );
  assert.equal(
    ownerTabHref("appointments", { filter: "pending", edit: "a1" }),
    "/owner/?tab=appointments&filter=pending&edit=a1",
  );
  assert.equal(ownerTabHref("team", { section: "featured" }), "/owner/?tab=team");
  assert.equal(ownerTabHref("team", { edit: "<x>" }), "/owner/?tab=team");
  const href = ownerTabHref("settings", { section: "links", focus: "x_url" });
  assert.deepEqual(parseOwnerTab(href, "owner"), {
    tab: "settings",
    section: "links",
    filter: null,
    edit: null,
    focus: "x_url",
  });
});

// --- featured services -----------------------------------------------------

test("featured: toggle adds, removes, and caps at MAX_FEATURED", () => {
  assert.equal(MAX_FEATURED, 6);
  assert.deepEqual(toggleFeatured([], "a"), { ids: ["a"], error: null });
  assert.deepEqual(toggleFeatured(["a", "b"], "a"), { ids: ["b"], error: null });
  const full = ["1", "2", "3", "4", "5", "6"];
  assert.deepEqual(toggleFeatured(full, "7"), { ids: full, error: "FEATURED_LIMIT" });
  // Removing from a full list still works.
  assert.deepEqual(toggleFeatured(full, "6"), {
    ids: ["1", "2", "3", "4", "5"],
    error: null,
  });
  assert.deepEqual(toggleFeatured(["a"], ""), {
    ids: ["a"],
    error: "INVALID_SERVICE_ID",
  });
  assert.deepEqual(toggleFeatured(null, "a"), { ids: ["a"], error: null });
  // Duplicates/overlong input are sanitized, input never mutated.
  const dirty = ["a", "a", "b", "c", "d", "e", "f", "g"];
  assert.deepEqual(toggleFeatured(dirty, "a").ids, ["b", "c", "d", "e", "f"]);
  assert.deepEqual(dirty, ["a", "a", "b", "c", "d", "e", "f", "g"]);
});

test("featured: move swaps neighbours and clamps at the edges", () => {
  assert.deepEqual(moveFeatured(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moveFeatured(["a", "b", "c"], "b", 1), ["a", "c", "b"]);
  assert.deepEqual(moveFeatured(["a", "b", "c"], "b", "up"), ["b", "a", "c"]);
  assert.deepEqual(moveFeatured(["a", "b", "c"], "b", "down"), ["a", "c", "b"]);
  assert.deepEqual(moveFeatured(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(moveFeatured(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
  assert.deepEqual(moveFeatured(["a", "b"], "zzz", 1), ["a", "b"]);
  assert.deepEqual(moveFeatured(["a", "b"], "a", 0), ["a", "b"]);
});

const svc = (id, sort_order, is_active = true) => ({ id, sort_order, is_active });

test("featured: orderFeatured follows featured order, active only", () => {
  const services = [svc("a", 1), svc("b", 2), svc("c", 3), svc("d", 4, false)];
  assert.deepEqual(
    orderFeatured(services, ["c", "a"]).map((s) => s.id),
    ["c", "a"],
  );
  // Inactive/unknown featured ids disappear instead of rendering dead cards.
  assert.deepEqual(
    orderFeatured(services, ["d", "nope", "b"]).map((s) => s.id),
    ["b"],
  );
});

test("featured: empty selection falls back to first 6 active by sort_order", () => {
  const services = [
    svc("s3", 3),
    svc("s1", 1),
    svc("off", 0, false),
    svc("s2", 2),
    svc("s5", 5),
    svc("s4", 4),
    svc("s7", 7),
    svc("s6", 6),
    svc("s8", 8),
  ];
  assert.deepEqual(
    orderFeatured(services, []).map((s) => s.id),
    ["s1", "s2", "s3", "s4", "s5", "s6"],
  );
  // All featured ids unusable -> same fallback.
  assert.deepEqual(
    orderFeatured(services, ["off", "nope"]).map((s) => s.id),
    ["s1", "s2", "s3", "s4", "s5", "s6"],
  );
  assert.deepEqual(orderFeatured([], []), []);
  assert.deepEqual(orderFeatured(null, null), []);
});
