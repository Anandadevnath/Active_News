import assert from "node:assert/strict";
import { test } from "node:test";

import { graphqlItems, isLoggedIn, pageItems, searchBody } from "./threads.js";
import { followedItems } from "./twitch.js";

test("Threads: the first post of each thread, linked as the server links it; a page without a post list throws", () => {
  const post = { code: "Ab_1", caption: { text: "Hi" }, user: { username: "jo.doe" }, taken_at: 1_700_000_000, like_count: 4 };
  const html = `<script type="application/json" data-sjs>${JSON.stringify({ feedData: { edges: [{ thread_items: [{ post }, { post: { ...post, code: "reply" } }] }] } })}</script>`;
  const items = pageItems(html);
  assert.deepEqual(items.map((i) => [i.id, i.author, i.metrics]), [["threads:https://www.threads.com/@jo.doe/post/Ab_1", "@jo.doe", { score: 4 }]]);
  assert.throws(() => pageItems("<html></html>"), /could not be read/);
});

test("Threads: a signed-out page is not the reader's, though it has posts", () => {
  const page = (id) => `["CurrentUserInitialData",[],{"ACCOUNT_ID":"0","USER_ID":"${id}","NON_FACEBOOK_USER_ID":"0"},270]`;
  assert.deepEqual([isLoggedIn(page("0")), isLoggedIn(page("123")), isLoggedIn("")], [false, true, false]);
});

test("Threads: a search asks the API page by page and reads its cursor", () => {
  const post = { code: "Ab_1", caption: { text: "Hi" }, user: { username: "jo" } };
  const answer = JSON.stringify({ data: { searchResults: { edges: [{ node: { thread: { thread_items: [{ post }] } } }], page_info: { has_next_page: true, end_cursor: "def" } } } });
  const page = graphqlItems(answer);
  assert.deepEqual([page.items.length, page.next], [1, "def"]);
  const variables = JSON.parse(new URLSearchParams(searchBody({ fbDtsg: "d", lsd: "l" }, "ai", "s1", "abc=")).get("variables"));
  assert.deepEqual([variables.query, variables.after, variables.serp_session_id, variables.__relay_internal__pv__BarcelonaIsLoggedInrelayprovider], ["ai", "abc=", "s1", true]);
});

test("Twitch: followed live channels become live stories; offline ones are dropped", () => {
  const stream = { title: "Speedrun", viewersCount: 12, broadcaster: { login: "jo", displayName: "Jo" } };
  const items = followedItems({ followedLiveUsers: { edges: [{ node: { stream } }, { node: { stream: null } }] } });
  assert.deepEqual(items.map((i) => [i.id, i.live, i.metrics.views]), [["twitch:https://www.twitch.tv/jo", true, 12]]);
  assert.deepEqual(followedItems({}), []);
});
