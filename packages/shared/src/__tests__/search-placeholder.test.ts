import { test } from "node:test";
import assert from "node:assert/strict";
import { keepSameSearch } from "../utils/search-placeholder";

const queryFor = (query: string) => ({
  queryKey: [["search", "global"], { input: { query, expand: ["shows"] }, type: "query" }],
});

test("keepSameSearch keeps open groups for the same text only", () => {
  const rows = { shows: [1, 2, 3] };
  assert.equal(keepSameSearch("phish")(rows, queryFor("phish")), rows);
  assert.equal(keepSameSearch("phish")(rows, queryFor("phoebe")), undefined);
  assert.equal(keepSameSearch("phish")(undefined, undefined), undefined);
});
