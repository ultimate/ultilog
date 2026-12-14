# Ultilog full user journey test plan

Source: [issue #47 — testing testing testing](https://github.com/ultimate/ultilog/issues/47). This document specifies proposed automated coverage.

## Execution and traceability

Run [UJ-01](#uj-01) through [UJ-11](#uj-11) in order in one Playwright Chromium scenario. The same skipper creates the data, returns with changed credentials, publishes a sheet, and deletes the account. Keep a fresh anonymous context for the public-link checks and a separate registered viewer for the sharing audience checks. Run [UJ-12](#uj-12) variants independently with focused fixtures.

Each step lists its recommended implementation level. **E2E** means browser, app server, and real test persistence. **UI** means a browser or component with controlled responses. **API** means HTTP or route-handler contracts, including response status and payload. **Integration** means real interactions between server modules and test storage or an external-service adapter. **Unit** means pure rules and calculations. Keep assertions for business-rule permutations at the focused levels listed in the tables.

Use the IDs in Playwright `test.step` labels or test names and cite the repository path and fragment in the test source, for example `docs/full-user-journey-test-plan.md#uj-08-03`. Use lowercase fragments with the uppercase IDs shown in the tables. Preserve IDs when editing or moving steps.

## Test environment and fixtures

- Start the app with the existing [Playwright configuration](../playwright.config.ts) and a disposable SQLite database. Use an isolated database per run and keep PostgreSQL mapping and cascade parity in database integration checks. Start with the existing `npm run test:e2e:ci` entry point.
- Use a unique skipper name and two unique `example.test` addresses (initial and replacement), two distinct valid passwords, and a separate verified viewer account. Route SMTP to a local test mailbox and retrieve messages by recipient and purpose. Follow the real verification URL through the browser. Keep credentials, verification URLs and synthetic personal data out of shared traces and logs.
- Use a synthetic primary crew profile and a distinct navigator. Create a sailing boat with two distinguishable engines. Prepare a manual passage with explicit offsets, departure and arrival times, valid positions, and cumulative log readings of 0 and 20 NM. Mark the passage as sailing and assign the skipper and navigator with explicit participation times. Use a second, consecutive interval for the scanned draft with two rows and zero logged mileage. Both sheets should fall within the selected license window. Expected combined mileage is 20 NM.
- Intercept `/api/logbook/scanner` and use deterministic scan data per the [scanner testing guidance](../README.md#logbook-scanner). For the connected journey, create the fixture-derived draft for the current account through the real sheet and line APIs from the test harness before fulfilling the intercepted response with its ID. Let normal logbook reads, review edits and subsequent steps hit the real server. Independently test scanner-to-database creation through the scanner route with the provider mocked.
- Wait on user-visible state or relevant responses. Retain step IDs in failure output and collect Playwright traces on failure with test-only data. Dispose of the database and mailbox even on failure. Use independent fixtures for retryable focused checks.

<a id="uj-01"></a>
## UJ-01 · Register and sign in

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-01-01"></a>UJ-01-01 | Open Register and submit the skipper name, initial email and valid password. | Registration leads to the check-email screen and a verification message arrives for the initial address. | E2E + mail integration |
| <a id="uj-01-02"></a>UJ-01-02 | From the check-email screen, choose Continue to app before confirming email. | The skipper can reach onboarding, Verify email is pending, and the account has one primary crew profile with empty boat and sheet lists. | E2E |

<a id="uj-02"></a>
## UJ-02 · Confirm email and start onboarding

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-02-01"></a>UJ-02-01 | Open the initial verification link from the mailbox and return to the authenticated app. | Confirmation succeeds and the Verify email task completes after profile refresh. | E2E + mail integration |
| <a id="uj-02-02"></a>UJ-02-02 | Follow the compliance task and read the compliance information, then return to onboarding. | The compliance task completes. Crew, personalization, boat and sheet tasks remain pending until their corresponding actions. | E2E + unit for detection |

<a id="uj-03"></a>
## UJ-03 · Change settings and credentials

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-03-01"></a>UJ-03-01 | Change theme to dark and set a nondefault date or time format. Reload and open a date-bearing view once a sheet exists. | Dark theme survives reload, Personalize view completes, and the selected format renders consistently on the sheet. | E2E + unit for formatting |
| <a id="uj-03-02"></a>UJ-03-02 | Change the account email using the current password. Open the new verification link. | Profile shows the replacement email and a pending verification state before confirmation. The replacement mailbox receives the link and confirmation restores verified status. | E2E + mail integration |
| <a id="uj-03-03"></a>UJ-03-03 | Change the password. In a fresh context, try the old email with the new password and the new email with the old password, then sign in with both new values. | Both obsolete combinations fail and the current combination opens the same skipper account with saved preferences. | E2E + integration for session invalidation |
| <a id="uj-03-04"></a>UJ-03-04 | Explicitly log out and open a private app route. Sign in again with the new credentials. | The signed-out browser is directed to login and private data is inaccessible. The new sign-in restores access. | E2E |

<a id="uj-04"></a>
## UJ-04 · Manage primary and additional crew

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-04-01"></a>UJ-04-01 | Edit the primary crew name, nationality, role, address and certificate. Reopen it after saving. | Values persist on the existing primary profile and Complete primary crew is complete. | E2E |
| <a id="uj-04-02"></a>UJ-04-02 | Create a separate navigator and reopen it. | Both profiles appear once with their distinct values. The navigator is available for sheet assignment. | E2E + API for crew CRUD |

<a id="uj-05"></a>
## UJ-05 · Create a boat with engines

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-05-01"></a>UJ-05-01 | Create the sailing boat with registration, flag and home port, and add two named engines with distinct details. Save and reopen. | The boat and both engines retain their values, the boat is selectable for a new sheet, and Create first boat completes. | E2E |
| <a id="uj-05-02"></a>UJ-05-02 | Swap the engines using the reorder controls and reload. | The revised order survives reload and each engine retains its own details. | E2E, covered in part by [technical-log.spec.ts](../tests/e2e/technical-log.spec.ts) |

<a id="uj-06"></a>
## UJ-06 · Create and use a manual logsheet

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-06-01"></a>UJ-06-01 | Create a sheet for the boat with the fixture route, departure and arrival times and explicit offsets. | The sheet opens as a draft, is listed once under the correct boat, and Create first logsheet completes. The checklist reflects completion of all six tasks. | E2E |
| <a id="uj-06-02"></a>UJ-06-02 | Assign the skipper and navigator, add the fixture log lines and enter an engine check and passage remark. Reload the sheet. | Crew roles and times, coordinates, log readings, check values and remarks persist. The route map shows the saved positions in order. | E2E + unit for ordering and route metrics |
| <a id="uj-06-03"></a>UJ-06-03 | Open print preview and inspect the print layout for the sheet. | The print view shows the selected sheet, its recorded rows and print headers. Interactive controls are hidden in print media. | UI, reuse [logbook-printing.spec.ts](../tests/e2e/logbook-printing.spec.ts) |

<a id="uj-07"></a>
## UJ-07 · Import and review a scanned logsheet

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-07-01"></a>UJ-07-01 | Open Scan / Import, choose the fixture photo and accept the privacy notice. | Upload is disabled before consent. After confirmation, the scanning state appears and one scan request is submitted. | E2E with scan interception |
| <a id="uj-07-02"></a>UJ-07-02 | Return the ID of the fixture-derived draft and let the browser open it. | The new sheet opens with the fixture's extracted route and rows, draft status, and the verification notice and warning at the expected field. The manual sheet still exists. | E2E + scanner route integration |
| <a id="uj-07-03"></a>UJ-07-03 | Correct the flagged field and save. Reopen the sheet from the list. | The correction persists, the resolved warning clears, and the scanned sheet is available for the next steps. | E2E + unit for warning resolution |

<a id="uj-08"></a>
## UJ-08 · Manage Turns

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-08-01"></a>UJ-08-01 | Open Turns with the two fixture intervals. Rename the turn containing the manual passage and reload. | The turn shows the expected sheet portions, boat and crew, and the new name persists. | E2E |
| <a id="uj-08-02"></a>UJ-08-02 | Choose Split, select the fixture boundary between the intervals, review the preview and apply it. | Two turns show the expected boundaries and portions. Combined allocated mileage equals the original fixture total. | E2E + unit for partitioning and allocation |
| <a id="uj-08-03"></a>UJ-08-03 | Open the later turn's filtered sheet list, return to Turns, merge it with the earlier turn, and reload. | The filtered list includes the later sheet. After merge, one turn contains both portions and the total mileage is preserved. | E2E + integration for saved turn state |

<a id="uj-09"></a>
## UJ-09 · Share a logsheet

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-09-01"></a>UJ-09-01 | Confirm that an anonymous browser cannot read the manual sheet before it is shared. Set master data and log lines to Public, and keep skipper, crew and remarks Private. Save and capture the generated share URL. | The sheet starts private and the selected audience settings persist after saving. | E2E |
| <a id="uj-09-02"></a>UJ-09-02 | Open the captured URL in an anonymous browser. Inspect the view and shared API response. | The title and public rows are available in read-only form. Private crew and remarks are absent from both the view and payload. Preserve the exact URL and sheet ID for UJ-11. | E2E + API for response projection |

<a id="uj-10"></a>
## UJ-10 · Track a license

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-10-01"></a>UJ-10-01 | In Compliance, add the Swiss Hochseeausweis sailing license and set its reference date for the qualifying passage fixture. Open its checklist. | The selected license, reference date, manual requirements and computed progress are visible. Miles on sailing boats (`ch-7-a-2-1`) shows 20 NM achieved, 1,000 NM required and 980 NM remaining. | E2E + unit for eligibility, date windows and mileage |
| <a id="uj-10-02"></a>UJ-10-02 | Mark one manual requirement complete and reload. | The selection, reference date and completion survive reload, and the automatic mileage result is unchanged. | E2E + API for saved compliance state |

<a id="uj-11"></a>
## UJ-11 · Delete account and verify the share disappears

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-11-01"></a>UJ-11-01 | Attempt account deletion with an incorrect current password, then open the share again. | Deletion is rejected, the skipper can still open their own data, and the public share still resolves. | E2E |
| <a id="uj-11-02"></a>UJ-11-02 | Confirm deletion with the current password. Try signing in again with the replacement credentials. | Deletion succeeds, the skipper is signed out, and the deleted account cannot sign in or read private logbook data. | E2E + integration for account-owned data cleanup |
| <a id="uj-11-03"></a>UJ-11-03 | Open the exact URL saved in UJ-09 from a fresh anonymous context and request its shared API resource. | The page shows the unavailable state without sheet data and the API returns 404. The same URL resolved before deletion. | E2E + API |

<a id="uj-12"></a>
## UJ-12 · Focused variants

Each row is an independent case. Seed only the state needed for that case.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-01"></a>UJ-12-01 | Submit invalid registration and duplicate email cases. Confirm with expired, invalid and already-used verification tokens. | Invalid registration creates no new account. Token rejection leaves verification state unchanged. | API + integration |
| <a id="uj-12-02"></a>UJ-12-02 | Try changing credentials with the wrong current password, changing email to an existing address, and choosing a weak password. Exercise password reset with a verified account and an expired or used reset link. | Rejected changes preserve the working credentials. A valid reset changes the password and invalidates prior sessions. Expired and used links are rejected. | API + integration |
| <a id="uj-12-03"></a>UJ-12-03 | Manually complete an eligible onboarding task, then refresh. Try completing Verify email through the checklist before verification. | Eligible manual completion persists. The checklist offers no manual completion action for Verify email. | UI + unit |
| <a id="uj-12-04"></a>UJ-12-04 | Exercise log-line edit, reorder and delete on a disposable sheet and retrieve it again. | Persisted order and values match the edits and the removed row is absent. Recomputed metrics reflect the remaining rows. | API + unit |
| <a id="uj-12-05"></a>UJ-12-05 | Send an invalid image and simulate a provider failure, then retry with valid extraction. | Invalid input and provider failure yield recoverable errors without partial draft creation. The successful retry yields one reviewable draft. | API + integration, UI for recovery |
| <a id="uj-12-06"></a>UJ-12-06 | Preview a split within a sheet and cancel. Apply an eligible boundary edit with a known allocation. | Cancel leaves saved turn state intact. Applying the edit persists the selected boundary and preserves total allocated mileage. | UI + unit + integration |
| <a id="uj-12-07"></a>UJ-12-07 | Share master data with registered users and compare an anonymous reader with the independent viewer. Set the sheet back to Private and reopen both views. | Only the registered viewer can read the registered-only sheet. After revocation, both readers lose access. | API + UI |
| <a id="uj-12-08"></a>UJ-12-08 | As the independent viewer, copy a sheet with all copy-required sections visible. Repeat with a required section hidden. | An eligible copy creates a separate draft owned by the viewer. The ineligible request creates no draft. | API + integration, UI for action availability |
| <a id="uj-12-09"></a>UJ-12-09 | Vary license fixture dates and boat type, then remove the tracked license. | Eligibility and totals match the catalog filters for the chosen requirement. Removal persists and the license leaves the tracked list. | Unit + API |
| <a id="uj-12-10"></a>UJ-12-10 | Delete a fixture account with multiple shared sheets and tracked licenses. Query its former shares and check an independent account's records. | Every original share is unavailable, account-owned records are removed, and the independent account retains its data. | Integration + API |

## Existing tests to reuse

- [Authenticated persistence](../tests/e2e/authenticated-persistence.spec.ts) covers parts of login, onboarding entry, crew, boats and manual sheet persistence. Reuse the form and persistence patterns for UJ-01 and UJ-04–06.
- [Technical log](../tests/e2e/technical-log.spec.ts), [overview map](../tests/e2e/logbook-overview-map.spec.ts) and [printing](../tests/e2e/logbook-printing.spec.ts) provide focused checks for UJ-05–06.
- [Scanner browser spec](../tests/e2e/logbook-scanner.spec.ts), [scanner route tests](../tests/app/api/logbook-scanner-route.test.ts) and [scanner fixtures](../tests/fixtures/logbook-scanner/README.md) provide mocks and assertions for UJ-07 and UJ-12-05.
- [Profile](../tests/app/api/profile-route.test.ts), [email verification](../tests/app/api/email-verification-route.test.ts), [sharing](../tests/app/api/shared-logbooks-route.test.ts) and [compliance](../tests/app/api/compliance-route.test.ts) route tests are starting points for the focused checks.

The planned coverage is complete when the connected journey passes from registration to share removal, each focused case has a passing implementation, and test names or source comments reference the applicable step IDs.
