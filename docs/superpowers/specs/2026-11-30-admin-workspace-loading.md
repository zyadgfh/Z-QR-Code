# Shop admin workspace loading design

**Problem.** The shop workspace fetches details, team, and paginated orders in one `Promise.all`. A rejection prevents every result from being stored. The page then renders a spinner solely because details are absent, even after the request has failed. The screenshot's generic 500 message identifies a failed API call but not which one; Vercel logs are currently inaccessible because the integration is unauthenticated.

**Design.** Load shop details, staff, and orders independently. Each resource owns its loading and error state; a failure is labeled with the resource, ends that resource's spinner, and offers a retry for that resource. A successful resource remains visible even when another fails. Keep existing API contracts, authentication, order pagination, and server error behavior unchanged.

**Non-goals.** Do not guess at a Firestore index or change database/deployment configuration without evidence. No merge or production deployment.

**Acceptance.** (1) A rejected details request stops the shop spinner and shows an actionable retry. (2) A staff or orders rejection does not suppress successfully loaded shop details or sibling resources. (3) Each failed resource can be retried independently. (4) Existing backend admin routes and full client build remain green.
