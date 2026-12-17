# Ultilog full user journey test plan

Source: [issue #47 — testing testing testing](https://github.com/ultimate/ultilog/issues/47). This document specifies proposed automated coverage.

## Execution and traceability

Run [UJ-01](#uj-01) through [UJ-11](#uj-11) in order in one Playwright Chromium scenario. The same skipper creates the data, returns with changed credentials, publishes a sheet, and deletes the account. Keep a fresh anonymous context for the public-link checks and a separate registered viewer for the sharing audience checks. Run [UJ-12](#uj-12) variants, the [Turns regressions](#uj-13), the [other focused feature checks](#uj-14), and the [historical regressions](#uj-15) independently with focused fixtures.

Each table row is one executable step with a checkpoint before moving on. For focused checks, seed the prerequisites instead of repeating earlier browser steps. Each step lists its recommended implementation level. **E2E** means browser, app server, and real test persistence. **UI** means a browser or component with controlled responses. **API** means HTTP or route-handler contracts, including response status and payload. **Integration** means real interactions between server modules and test storage or an external-service adapter. **Unit** means pure rules and calculations. Keep assertions for business-rule permutations at the focused levels listed in the tables.

Use the individual row IDs in Playwright `test.step` labels or test names. Link to the matching lowercase fragment, for example `docs/full-user-journey-test-plan.md#uj-08-03-02` for applying a merge. The original anchors, such as `#uj-08-03`, still point to the first step of each procedure. Preserve IDs when editing or moving steps.

The Playwright summary counts every case anchor in this plan under its UJ group.
A case fails if a linked result fails. It passes when its case-level test passes
or every documented step has a passing result. Cases with missing or skipped
results count as skipped. Use exact case or step IDs in Vitest and Playwright
test titles so the summary can include those results. Live OpenAI scanner
fixtures are counted by fixture folder using the Vitest report. The TOTAL row
sums every displayed journey group and live scanner folder, including cases
that were skipped or did not run.

## Test environment and fixtures

- Start the app with the existing [Playwright configuration](../playwright.config.ts) and a disposable SQLite database. Use an isolated database per run and keep PostgreSQL mapping and cascade parity in database integration checks. Start with the existing `npm run test:e2e:ci` entry point.
- Use a unique skipper name and two unique `example.test` addresses (initial and replacement), two distinct valid passwords, and a separate verified viewer account. Route SMTP to a local test mailbox and retrieve messages by recipient and purpose. Follow the real verification URL through the browser. Keep credentials, verification URLs and synthetic personal data out of shared traces and logs.
- Use skipper name `Harbor Test Skipper`, navigator name `Harbor Test Navigator`, and boat name `Harbor Test Sailboat`, each with the run suffix. Set engine names and labels to `Port Engine` / `Port` and `Starboard Engine` / `Starboard`. Use synthetic crew address and certificate values. Create a sailing boat with two distinguishable engines. Prepare a manual passage with explicit offsets, departure and arrival times, valid positions, and cumulative log readings of 0 and 20 NM. Mark the passage as sailing and assign the skipper and navigator with explicit participation times. Set the license reference date to 2026-07-01. The manual passage runs from 2026-07-04 09:00 to 12:00 at UTC+02:00, from Test Harbor to Test Anchorage. Use 43.30° N, 5.35° E at departure and 43.05° N, 5.65° E at arrival. The scanned draft runs from 12:00 to 14:00 at the same offset, with two rows, zero logged mileage and a missing latitude warning on the first row. Use 43.05° N as the correction. Use 12:00 local time as the split boundary. Both sheets should fall within the selected license window. Expected combined mileage is 20 NM.
- Intercept `/api/logbook/scanner` and use deterministic scan data per the [scanner testing guidance](../README.md#logbook-scanner). For the connected journey, create the fixture-derived draft for the current account through the real sheet and line APIs from the test harness before fulfilling the intercepted response with its ID. Let normal logbook reads, review edits and subsequent steps hit the real server. Independently test scanner-to-database creation through the scanner route with the provider mocked.
- Wait on user-visible state or relevant responses. Retain step IDs in failure output and collect Playwright traces on failure with test-only data. Dispose of the database and mailbox even on failure. Use independent fixtures for retryable focused checks.

<a id="uj-01"></a>
## UJ-01 · Register and sign in

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-01-01"></a><a id="uj-01-01-01"></a>UJ-01-01-01 | Open /register. | Name, email, password and confirmation fields are available. | E2E |
| <a id="uj-01-01-02"></a>UJ-01-01-02 | Enter the skipper name and initial address. Fill both password fields with the initial password. | The form is ready to submit. | E2E |
| <a id="uj-01-01-03"></a>UJ-01-01-03 | Submit the form. | The browser opens the check-email screen for the initial address. | E2E |
| <a id="uj-01-01-04"></a>UJ-01-01-04 | Read the mailbox for the initial address. | One verification message contains a link to the test app. | Mail integration |
| <a id="uj-01-02"></a><a id="uj-01-02-01"></a>UJ-01-02-01 | Select Continue to app on the check-email screen. | The skipper lands in the authenticated app with Verify email pending. | E2E |
| <a id="uj-01-02-02"></a>UJ-01-02-02 | Open Crew manager. | Exactly one crew profile exists and is identified as the primary profile. | E2E |
| <a id="uj-01-02-03"></a>UJ-01-02-03 | Open Boat manager, then Logsheet list. | Both lists are empty. | E2E |

<a id="uj-02"></a>
## UJ-02 · Confirm email and start onboarding

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-02-01"></a><a id="uj-02-01-01"></a>UJ-02-01-01 | Open the verification link from UJ-01 in the skipper's browser. | The verification page reports success. | E2E |
| <a id="uj-02-01-02"></a>UJ-02-01-02 | Return to the app and refresh the profile by reloading. | Verify email is complete in onboarding. | E2E |
| <a id="uj-02-02"></a><a id="uj-02-02-01"></a>UJ-02-02-01 | Open Compliance using the onboarding task link. | The compliance view loads and displays the compliance information. | E2E |
| <a id="uj-02-02-02"></a>UJ-02-02-02 | Return to onboarding and reload. | Read compliance is complete. Personalization, crew, first boat and first sheet are pending. | E2E |

<a id="uj-03"></a>
## UJ-03 · Change settings and credentials

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-03-01"></a><a id="uj-03-01-01"></a>UJ-03-01-01 | Open Profile and select the dark theme. | The app switches to dark theme. | E2E |
| <a id="uj-03-01-02"></a>UJ-03-01-02 | Choose a different date or time format and reload. | The theme and format controls retain the selections. Personalize view is complete. | E2E |
| <a id="uj-03-02"></a><a id="uj-03-02-01"></a>UJ-03-02-01 | Enter the replacement address and initial password in the email change form and submit. | Profile shows the replacement address as unverified. | E2E |
| <a id="uj-03-02-02"></a>UJ-03-02-02 | Read the replacement mailbox. | A verification message for the replacement address contains a link to the test app. | Mail integration |
| <a id="uj-03-02-03"></a>UJ-03-02-03 | Open the replacement link and reload the app. | The replacement address is verified and Verify email is complete. | E2E |
| <a id="uj-03-03"></a><a id="uj-03-03-01"></a>UJ-03-03-01 | In Profile, fill current password with the initial password and both new-password fields with the replacement password. Submit. | The password change succeeds. | E2E |
| <a id="uj-03-03-02"></a>UJ-03-03-02 | In fresh browser contexts, submit the old address with the replacement password and the replacement address with the initial password. | Both attempts show invalid credentials and establish no authenticated session. | E2E |
| <a id="uj-03-03-03"></a>UJ-03-03-03 | Sign in with the replacement address and replacement password. | The same skipper account opens with the saved theme and format. | E2E |
| <a id="uj-03-04"></a><a id="uj-03-04-01"></a>UJ-03-04-01 | Use the app's logout action. | The browser returns to the signed-out view. | E2E |
| <a id="uj-03-04-02"></a>UJ-03-04-02 | Navigate directly to a private module URL captured before logout. | The browser goes to login and displays no private logbook data. | E2E |
| <a id="uj-03-04-03"></a>UJ-03-04-03 | Sign in again with the replacement credentials. | The skipper can open the private module again. | E2E |

<a id="uj-04"></a>
## UJ-04 · Manage primary and additional crew

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-04-01"></a><a id="uj-04-01-01"></a>UJ-04-01-01 | Open the primary profile in Crew manager. Enter the synthetic name, nationality, role, address and certificate. | The five edited values are visible in the form. | E2E |
| <a id="uj-04-01-02"></a>UJ-04-01-02 | Save and reopen the primary profile. | All five values persist and exactly one profile is marked primary. | E2E |
| <a id="uj-04-01-03"></a>UJ-04-01-03 | Return to onboarding. | Complete primary crew is complete. | E2E |
| <a id="uj-04-02"></a><a id="uj-04-02-01"></a>UJ-04-02-01 | Select New crew, fill the navigator's name, nationality and role, and save. | Crew manager lists the navigator once alongside the primary profile. | E2E |
| <a id="uj-04-02-02"></a>UJ-04-02-02 | Reload and reopen the navigator profile. | Saved values persist and the navigator has a different ID from the primary profile. | E2E |

<a id="uj-05"></a>
## UJ-05 · Create a boat with engines

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-05-01"></a><a id="uj-05-01-01"></a>UJ-05-01-01 | Select New boat. Enter the fixture name, registration, flag and home port, and choose Sail as the boat type. | The boat form shows the selected identity and type. | E2E |
| <a id="uj-05-01-02"></a>UJ-05-01-02 | Add two engines. Give them distinct names and labels, then select Create boat. | The boat appears once in Boat manager. | E2E |
| <a id="uj-05-01-03"></a>UJ-05-01-03 | Reopen the boat and inspect its engine list. | Both engines retain their names, labels and initial order. | E2E |
| <a id="uj-05-01-04"></a>UJ-05-01-04 | Return to onboarding. | Create first boat is complete. | E2E |
| <a id="uj-05-02"></a><a id="uj-05-02-01"></a>UJ-05-02-01 | Use the reorder arrow for the second engine and save. | The second engine appears first. | E2E |
| <a id="uj-05-02-02"></a>UJ-05-02-02 | Reload and reopen the boat. | The saved order and each engine's original details persist. | E2E |

<a id="uj-06"></a>
## UJ-06 · Create and use a manual logsheet

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-06-01"></a><a id="uj-06-01-01"></a>UJ-06-01-01 | In Logsheet list select New sheet, enter the fixture title and select the saved boat. | The form shows the correct boat. | E2E |
| <a id="uj-06-01-02"></a>UJ-06-01-02 | Enter the departure and arrival positions, local times and both UTC offsets from the fixture. Save. | The browser opens the new draft detail with the correct route and times in the preferred display format. | E2E |
| <a id="uj-06-01-03"></a>UJ-06-01-03 | Return to the list and then to onboarding. | The draft is listed once. Onboarding shows completion of all six tasks. | E2E |
| <a id="uj-06-02"></a><a id="uj-06-02-01"></a>UJ-06-02-01 | Open the manual draft and assign the primary profile as skipper and the navigator as crew. Enter the fixture embarkation and disembarkation times and save. | Both assignments appear with their corresponding times. | E2E |
| <a id="uj-06-02-02"></a>UJ-06-02-02 | Add the departure row with its timestamp, coordinates and 0 NM reading. Add the arrival row with its timestamp, coordinates and 20 NM reading. | Both rows are visible in chronological order with distinct positions. | E2E |
| <a id="uj-06-02-03"></a>UJ-06-02-03 | Add an engine check and a distinctive passage remark, save and reload. | Both assignments, both rows, the check and the remark persist. | E2E |
| <a id="uj-06-02-04"></a>UJ-06-02-04 | Inspect the route map on the sheet. | The route connects the two saved positions in chronological order. | E2E |
| <a id="uj-06-03"></a><a id="uj-06-03-01"></a>UJ-06-03-01 | Open the sheet's print action and emulate print media. | The selected sheet title, recorded rows and print header are visible. | UI |
| <a id="uj-06-03-02"></a>UJ-06-03-02 | Inspect editor controls in print media. | Editing controls are hidden. | UI |

<a id="uj-07"></a>
## UJ-07 · Import and review a scanned logsheet

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-07-01"></a><a id="uj-07-01-01"></a>UJ-07-01-01 | From Logsheet list choose Scan / Import, then Import photos. Select the fixture image and the saved boat in the scan configuration. | The configuration appears and Continue and upload is disabled before consent. | E2E |
| <a id="uj-07-01-02"></a>UJ-07-01-02 | Check the privacy consent and select Continue and upload. | Scanning progress appears and exactly one scanner request is captured. | E2E |
| <a id="uj-07-02"></a><a id="uj-07-02-01"></a>UJ-07-02-01 | Create the fixture-derived sheet and rows using the test harness, then return the draft ID in the intercepted scan response. | The browser navigates to that draft's detail URL. | E2E |
| <a id="uj-07-02-02"></a>UJ-07-02-02 | Inspect route fields, rows and the warning for the missing latitude. | The draft has the expected extraction and the warning points to the intended row and field. A logbook read still lists the manual sheet. | E2E |
| <a id="uj-07-03"></a><a id="uj-07-03-01"></a>UJ-07-03-01 | Enter the fixture latitude in the warned row and save the row. | The field shows the corrected latitude and its missing-field warning clears. | E2E |
| <a id="uj-07-03-02"></a>UJ-07-03-02 | Return to the list and reopen the scanned draft. | The corrected latitude persists and the resolved warning stays cleared. | E2E |

<a id="uj-08"></a>
## UJ-08 · Manage Turns

For shared sheets, estimates and saved grouping, see the [Turns regressions](#uj-13).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-08-01"></a><a id="uj-08-01-01"></a>UJ-08-01-01 | Open Turns and expand the turn containing the manual passage. | The turn includes both fixture intervals, the saved boat, assigned crew and 20 NM total. | E2E |
| <a id="uj-08-01-02"></a>UJ-08-01-02 | Use Rename, enter the fixture turn name, save and reload. | The name persists on the turn containing the same two intervals. | E2E |
| <a id="uj-08-02"></a><a id="uj-08-02-01"></a>UJ-08-02-01 | Choose Split, select the fixture boundary between the sheets and open Preview. | The preview shows two turns with the intended boundary and portions. | E2E |
| <a id="uj-08-02-02"></a>UJ-08-02-02 | Select Apply. | Two turns are saved and their combined mileage remains 20 NM. | E2E |
| <a id="uj-08-03"></a><a id="uj-08-03-01"></a>UJ-08-03-01 | Open View sheets for the later turn. | The filtered list contains the scanned sheet and excludes the earlier manual sheet. | E2E |
| <a id="uj-08-03-02"></a>UJ-08-03-02 | Return to Turns and choose Merge with previous on the later turn. Review the preview and apply. | One turn contains both sheet portions and totals 20 NM. | E2E |
| <a id="uj-08-03-03"></a>UJ-08-03-03 | Reload Turns. | The merged state persists. | E2E |

<a id="uj-09"></a>
## UJ-09 · Share a logsheet

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-09-01"></a><a id="uj-09-01-01"></a>UJ-09-01-01 | Request the manual sheet's shared resource anonymously before enabling sharing. | The resource returns 404. | API |
| <a id="uj-09-01-02"></a>UJ-09-01-02 | In the sheet's sharing settings set master data and log lines to Public. Set skipper, crew and remarks to Private and save. | The settings persist after reopening the panel and a share URL is available. | E2E |
| <a id="uj-09-01-03"></a>UJ-09-01-03 | Record the full share URL and owner and sheet identifiers from the shared resource. | UJ-09-02 and UJ-11-03 can reuse the exact same resource identifiers. | E2E |
| <a id="uj-09-02"></a><a id="uj-09-02-01"></a>UJ-09-02-01 | Open the saved URL in a fresh anonymous browser context. | The title and rows are visible in read-only form. Crew identities and the distinctive private remark are absent. | E2E |
| <a id="uj-09-02-02"></a>UJ-09-02-02 | Read the corresponding shared resource anonymously. | The payload contains the public rows and omits the private crew and remarks data. | API |

<a id="uj-10"></a>
## UJ-10 · Track a license

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-10-01"></a><a id="uj-10-01-01"></a>UJ-10-01-01 | In Compliance select the Swiss Hochseeausweis sailing license and open its checklist. | The license card and its requirements appear once. | E2E |
| <a id="uj-10-01-02"></a>UJ-10-01-02 | Set the fixture reference date and commit the field. | The card shows the saved date. Miles on sailing boats (ch-7-a-2-1) shows 20 NM achieved, 1,000 NM required and 980 NM remaining. | E2E |
| <a id="uj-10-02"></a><a id="uj-10-02-01"></a>UJ-10-02-01 | Check a manual requirement on the license card. | The requirement displays as complete and mileage stays at 20 NM. | E2E |
| <a id="uj-10-02-02"></a>UJ-10-02-02 | Reload Compliance. | The license selection, reference date and manual completion persist. | E2E |

<a id="uj-11"></a>
## UJ-11 · Delete account and verify the share disappears

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-11-01"></a><a id="uj-11-01-01"></a>UJ-11-01-01 | In Profile, enter an incorrect current password and type `DELETE` in the confirmation field. Submit the Delete account form. | The app reports the password rejection and the skipper remains signed in. | E2E |
| <a id="uj-11-01-02"></a>UJ-11-01-02 | Open the manual sheet as skipper and the captured share URL anonymously. | The skipper's draft and the published view are both still accessible. | E2E |
| <a id="uj-11-02"></a><a id="uj-11-02-01"></a>UJ-11-02-01 | Return to Profile, enter the replacement password, type `DELETE` in the confirmation field, and submit the Delete account form. | Deletion succeeds and the skipper is signed out. | E2E |
| <a id="uj-11-02-02"></a>UJ-11-02-02 | Try signing in with the replacement credentials and opening a private route. | Login fails and private data is inaccessible. | E2E |
| <a id="uj-11-03"></a><a id="uj-11-03-01"></a>UJ-11-03-01 | Open the exact URL verified in UJ-09-02 from a fresh anonymous context. | The app shows the unavailable state with no sheet title or rows. | E2E |
| <a id="uj-11-03-02"></a>UJ-11-03-02 | Request the same shared API resource verified in UJ-09-02. | The response is 404 and contains no sheet data. | API |

<a id="uj-12"></a>
## UJ-12 · Validation, failure and recovery

Each procedure in this section starts with an independent fixture. Execute its rows in order and reset the fixture before re-running the procedure. Use the app origin for authenticated mutations. Read state after a rejected request to verify that no data changed.

<a id="uj-12-01"></a>
### UJ-12-01 · Registration and verification rejection

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-01-01"></a>UJ-12-01-01 | Starting with an empty test mailbox, submit registration with a valid address and password but omit the name. | Registration is rejected. No account or verification message is created. | API |
| <a id="uj-12-01-02"></a>UJ-12-01-02 | Supply a name and submit the valid fixture once. | The response is 201. Save the account ID and use the new account as the baseline for the duplicate-email procedure in [UJ-12-18](#uj-12-18). | API |
| <a id="uj-12-01-03"></a>UJ-12-01-03 | For an unverified account, submit an invalid token and then a fixture token past its expiry. | Both requests fail and the account remains unverified. | Integration |
| <a id="uj-12-01-04"></a>UJ-12-01-04 | Confirm with a fresh token, then submit that same token again. | The first request verifies the account. The replay is rejected and the verified timestamp stays the same. | Integration |

<a id="uj-12-02"></a>
### UJ-12-02 · Credential changes and password reset

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-02-01"></a>UJ-12-02-01 | Submit an email change with a wrong current password and then with a correct password and a second account's address. | Both changes fail. The initial address and verification state are retained and no replacement message is sent. | API |
| <a id="uj-12-02-02"></a>UJ-12-02-02 | Submit a password change with a wrong current password, then with the correct current password and an invalid new password. | Both changes fail. The initial credentials still establish a session. | API |
| <a id="uj-12-02-03"></a>UJ-12-02-03 | Request a reset for a verified account. Try an expired token, then complete the reset with a fresh mailbox link. | The expired token leaves the credentials unchanged. The fresh token changes the password and invalidates the old session. | Integration |
| <a id="uj-12-02-04"></a>UJ-12-02-04 | Submit the used reset token again with another password. | The replay fails and the newly reset password still works. | Integration |

<a id="uj-12-03"></a>
### UJ-12-03 · Onboarding completion rules

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-03-01"></a>UJ-12-03-01 | Open onboarding for an unverified fixture and inspect Verify email. | No manual completion control is available for Verify email. | UI |
| <a id="uj-12-03-02"></a>UJ-12-03-02 | Manually complete an eligible task and reload. | The eligible task stays complete and Verify email stays pending. | E2E |

<a id="uj-12-04"></a>
### UJ-12-04 · Log-line edits, ordering and deletion

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-04-01"></a>UJ-12-04-01 | Seed three ordered rows on a sheet. Update the middle row using its current revision. | The expected field and revision change while the other rows are unchanged. | API |
| <a id="uj-12-04-02"></a>UJ-12-04-02 | Reorder the three IDs and fetch the sheet. | The returned sequence matches the submitted order. | API |
| <a id="uj-12-04-03"></a>UJ-12-04-03 | Delete one row with its current revision and fetch again. | Exactly two rows remain in the relative order requested. | API |
| <a id="uj-12-04-04"></a>UJ-12-04-04 | Calculate metrics for those two fixture rows. | Totals reflect the retained readings and propulsion inputs. | Unit |

<a id="uj-12-05"></a>
### UJ-12-05 · Scanner errors and retry

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-05-01"></a>UJ-12-05-01 | Submit a scan using an unsupported file type and inspect the sheet list. | The route rejects the upload and creates no draft. | API |
| <a id="uj-12-05-02"></a>UJ-12-05-02 | Submit a supported image with the provider stubbed to fail. Read the sheet list again. | The route returns a scanner error and the count stays unchanged. | API + integration |
| <a id="uj-12-05-03"></a>UJ-12-05-03 | Return the scanner error for one upload, then retry with the success fixture. | An error is visible and the user can retry. The successful response opens the fixture draft once. | UI |
| <a id="uj-12-05-04"></a>UJ-12-05-04 | Submit the supported image to the scanner route with deterministic successful extraction. | Exactly one draft and its expected rows are persisted. | Integration |

<a id="uj-12-06"></a>
### UJ-12-06 · Turn preview cancellation and boundary edits

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-06-01"></a>UJ-12-06-01 | Open a turn spanning a fixture sheet and preview a split inside that sheet, then cancel. | The preview shows two portions. After cancellation the original turn stays visible. | UI |
| <a id="uj-12-06-02"></a>UJ-12-06-02 | Reload, then apply a valid boundary edit using a fixture with known mileage allocation. | The cancelled preview had no persisted effects. The applied edit is saved and retains the original combined mileage. | Integration |

<a id="uj-12-07"></a>
### UJ-12-07 · Share audience and revocation

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-07-01"></a>UJ-12-07-01 | Set master data to Registered and open the share as both the anonymous visitor and the independent registered viewer. | The visitor cannot read the sheet. The registered viewer can read it. | API + UI |
| <a id="uj-12-07-02"></a>UJ-12-07-02 | Set master data back to Private, then open both views again. | The original link is unavailable to both readers and their shared API responses contain no sheet data. | API + UI |

<a id="uj-12-08"></a>
### UJ-12-08 · Shared sheet copy eligibility

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-08-01"></a>UJ-12-08-01 | Make master data, log lines and technical log visible to the registered viewer. Copy the shared sheet as that viewer. | A distinct draft ID is returned and belongs to the viewer. | API |
| <a id="uj-12-08-02"></a>UJ-12-08-02 | Hide technical log, then reopen the share and attempt a copy as the viewer. | The view offers no enabled copy action. The rejected request leaves the viewer's draft count unchanged. | API + UI |

<a id="uj-12-09"></a>
### UJ-12-09 · License eligibility and removal

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-09-01"></a>UJ-12-09-01 | Calculate the sailing mileage requirement with a qualifying sailing sheet and comparable sheets outside the date window and on a motor boat. | Only the in-window sailing sheet contributes to achieved mileage. | Unit |
| <a id="uj-12-09-02"></a>UJ-12-09-02 | Remove the tracked fixture license and retrieve current compliance state. | The license is absent from the tracked list. | API |

<a id="uj-12-10"></a>
### UJ-12-10 · Account data and share cleanup

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-10-01"></a>UJ-12-10-01 | Seed two public sheets and a tracked license for the skipper, plus distinct data for an independent account. Delete the skipper with the valid current password. | The skipper and their owned data are removed. The independent account can still read its records. | Integration |
| <a id="uj-12-10-02"></a>UJ-12-10-02 | Request both former public shares and the independent account's public fixture share. | Both former shares return 404. The independent share still resolves. | API |


<a id="uj-12-11"></a>
### UJ-12-11 · Missing registration name and mismatched passwords

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-11-01"></a>UJ-12-11-01 | Open Register. Fill a unique valid email and matching passwords but leave Name blank. Submit. | Name is reported as required and the form remains open without a registration request. | UI |
| <a id="uj-12-11-02"></a>UJ-12-11-02 | Enter a name and replace the confirmation with a different value. Submit. | A password mismatch message appears and the form stays open. | UI |
| <a id="uj-12-11-03"></a>UJ-12-11-03 | Restore the matching confirmation and submit. | The check-email screen appears for the new account. | E2E |

<a id="uj-12-12"></a>
### UJ-12-12 · Incomplete primary crew and missing crew name

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-12-01"></a>UJ-12-12-01 | Fill the primary crew profile with valid name, nationality, role and address. Leave Certificate empty, save and reopen onboarding. | The profile can be saved but Complete primary crew remains pending. | E2E |
| <a id="uj-12-12-02"></a>UJ-12-12-02 | Enter a certificate and save. Return to onboarding. | The task now completes and only one primary crew profile exists. | E2E |
| <a id="uj-12-12-03"></a>UJ-12-12-03 | Open New crew, leave Name blank, and submit. | Name is reported as required. No crew entry is added. | UI |

<a id="uj-12-13"></a>
### UJ-12-13 · Missing engine label

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-13-01"></a>UJ-12-13-01 | Open New boat, fill the boat name, add an engine and enter its name but leave its label blank. Select Create boat. | The label is required, the form retains entered values and no boat is added. | UI |
| <a id="uj-12-13-02"></a>UJ-12-13-02 | Supply the missing label and submit, then reload Boat manager. | Exactly one boat exists with the expected engine name and label. | E2E |

<a id="uj-12-14"></a>
### UJ-12-14 · Missing sheet data and unknown boat

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-14-01"></a>UJ-12-14-01 | Start with a valid focused sheet payload, remove the crew array and submit it to the sheet create route. | The response is 400 with invalid_payload. The sheet count remains unchanged. | API |
| <a id="uj-12-14-02"></a>UJ-12-14-02 | Restore the crew array and replace boatId with a valid-shaped ID absent from the skipper's boat list. Resubmit. | The response is 409 with missing_boat. No draft is created. | API |
| <a id="uj-12-14-03"></a>UJ-12-14-03 | Replace boatId with the ID of the skipper's active boat and resubmit. | The draft is created once against that boat. | API |

<a id="uj-12-15"></a>
### UJ-12-15 · Stale sheet revision and retry

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-15-01"></a>UJ-12-15-01 | Read one editable draft twice, keeping both copies at the same revision. Change its title using the first copy. | The update succeeds and advances the revision. | API |
| <a id="uj-12-15-02"></a>UJ-12-15-02 | Change the same title using the second copy with its stale revision. | The response is 409 with revision_conflict. The first update is still stored. | API |
| <a id="uj-12-15-03"></a>UJ-12-15-03 | Read the current revision and retry the second edit using it. | The retry succeeds and a new read returns the retried title. | API |

<a id="uj-12-16"></a>
### UJ-12-16 · Invalid license reference date

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-16-01"></a>UJ-12-16-01 | Read the tracked license with its valid reference date, then submit an impossible date such as 2026-02-30. | The update returns 400 and a subsequent read still shows the original date. | API |
| <a id="uj-12-16-02"></a>UJ-12-16-02 | Submit a valid replacement date and retrieve the license again. | The replacement persists. | API |

<a id="uj-12-17"></a>
### UJ-12-17 · Missing deletion password and invalid confirmation

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-17-01"></a>UJ-12-17-01 | With a fixture account and active public share, open Profile, type `DELETE` in the confirmation field, leave the password blank and submit the form. | The UI prevents deletion. The profile and share still resolve. | UI + API |
| <a id="uj-12-17-02"></a>UJ-12-17-02 | Enter the correct password, replace the confirmation text with lowercase `delete` and submit. | The app prompts for the exact confirmation text and issues no deletion request. | UI |
| <a id="uj-12-17-03"></a>UJ-12-17-03 | Reload Profile and reopen the same share anonymously. | The account still exists, the user remains signed in and the public share still resolves. | UI + API |

<a id="uj-12-18"></a>
### UJ-12-18 · Registration with an existing email

Start with an existing account and record its account ID, primary crew ID and mailbox message count. Use a different valid name and password for the new attempt so the email is the only conflict.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-18-01"></a>UJ-12-18-01 | In a fresh browser context, open Register. Enter the new name, the existing email, and the new password in both password fields. Submit. | Registration shows a generic error and stays on the form. The browser remains signed out. | E2E |
| <a id="uj-12-18-02"></a>UJ-12-18-02 | Run an independent variant against POST /api/register using an uppercase form of the existing email and a different valid name. | The response is 400 with the generic registration error. The account count, original account ID, original primary crew ID and mailbox message count stay the same. | API + integration |
| <a id="uj-12-18-03"></a>UJ-12-18-03 | Sign in with the original credentials. Then, in a separate signed-out context, submit the rejected name and password with a fresh unused email. | Original credentials still work. The corrected registration creates a distinct account with its own primary crew profile and sends one verification message to the new address. | E2E + mail integration |

<a id="uj-12-19"></a>
### UJ-12-19 · Save a log line with required data missing

Start with an unlocked sheet containing one known row. For each variant, omit only one required value. Use an explicit date, time and offset for the valid timestamp, and use valid coordinates for fields outside the variant.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-19-01"></a>UJ-12-19-01 | Open the draft and add a row. Enter the fixture date and time with an offset and a valid longitude. Leave latitude blank and choose Save line. | The validation message calls out required date, time and coordinates. The row stays editable and no line creation request is sent. | E2E |
| <a id="uj-12-19-02"></a>UJ-12-19-02 | Read the sheet from the server before fixing the row. | The initial row is still the only persisted row and its contents are unchanged. | API |
| <a id="uj-12-19-03"></a>UJ-12-19-03 | Fill in the missing latitude, save the same row and reload the sheet. | Exactly one row is added. Its saved timestamp and coordinates match the entered values. | E2E |
| <a id="uj-12-19-04"></a>UJ-12-19-04 | Starting from a valid line payload, run independent POST requests to /api/logbook/sheets/{id}/lines with time set to an empty string, a timestamp without an offset, null latitude, and null longitude. Also test latitude 91 and longitude 181 independently. | Each request returns 400 with invalid_payload. A fresh read still returns only the fixture row. | API |
| <a id="uj-12-19-05"></a>UJ-12-19-05 | For the persisted row, submit an otherwise valid PUT to /api/logbook/sheets/{id}/lines/{lineId} using its current revision and null longitude. | The response is 400 with invalid_payload. The stored longitude and revision stay the same. | API |

<a id="uj-12-20"></a>
### UJ-12-20 · Copy the same shared sheet twice

Use a verified viewer with an eligible destination boat. Give the viewer access to all copy-required sections and record their initial sheet count.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-12-20-01"></a>UJ-12-20-01 | POST a create copy request with the destination boat ID. Record the returned copy ID. | The viewer acquires one draft sourced from the shared sheet. | API |
| <a id="uj-12-20-02"></a>UJ-12-20-02 | Repeat the request for the same source and destination without allowDuplicate. | The response is 409 with duplicate_shared_copy and the prior copy ID. The viewer still has exactly one copy. | API |
| <a id="uj-12-20-03"></a>UJ-12-20-03 | Open the public sheet as the viewer and start the copy flow again. Back out of the prompt for the existing copy. | The flow identifies the existing copy and cancelling leaves the viewer's sheet count unchanged. | UI |

<a id="uj-13"></a>
## UJ-13 · Turns behavior and regression priorities

[PR #493](https://github.com/ultimate/ultilog/pull/493) defines a turn as a time interval. A single sheet can contribute to multiple turns. The highest-priority assertions are correct interval membership, conserved totals, and persistence of owner decisions. UJ-08 covers the connected journey. Run the fixtures below independently to exercise these rules. Reuse the existing [browser tests](../tests/e2e/turns.spec.ts), [turn domain tests](../tests/app/turns.test.ts), [timezone tests](../tests/app/turn-timezone.test.ts) and [database contracts](../tests/app/lib/db/logbook-database-contract.ts) where they already assert the outcome.

<a id="uj-13-01"></a>
### UJ-13-01 · Automatic grouping and split suggestions

Use dated sheets in July 2026 at UTC+02:00. Boat A sails July 4, records a harbor-only sheet July 5, and sails July 6. Boat B first records July 8 at 08:00, leaving July 7 unrecorded. Add an undated sheet.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-13-01-01"></a>UJ-13-01-01 | Open Turns after creating the fixtures. | July 4–6 form one turn. July 8 starts a second turn. The undated sheet is listed as unassigned. | Unit + UI |
| <a id="uj-13-01-02"></a>UJ-13-01-02 | In separate fixture runs, keep the boat unchanged across the July 7 gap, then put Boat B's sheet on July 7 so there is no gap. | A gap alone and a boat change alone each start a new turn. | Unit |
| <a id="uj-13-01-03"></a>UJ-13-01-03 | In the original fixture merge both turns. Open Split and inspect the July 8 08:00 option. | The merged boundary remains available. One chronological row shows both boat change and recording gap, plus the relevant sheet and UTC+02:00. | E2E |
| <a id="uj-13-01-04"></a>UJ-13-01-04 | Select that row, choose Continue, open Preview, then cancel. | The selected local time is prefilled. Preview shows two results. Cancelling preserves the saved merge and its revision. | E2E + API |
| <a id="uj-13-01-05"></a>UJ-13-01-05 | Freeze the clock, then advance it past seven days after the latest recorded sailing time without writing another sheet. | Only the latest turn can show Ongoing. The marker expires while recorded-through and grouping remain intact. | Unit + UI |

<a id="uj-13-02"></a>
### UJ-13-02 · Overnight changeover within a single sheet

Use July 4, 2026, 22:00 through July 5 04:00 at UTC+05:30 and run the browser in UTC. Enter cumulative mileage 0 NM at departure, 10 NM at July 5 00:30 and 30 NM at arrival. Model all mileage as sailing. The skipper stays aboard. Alex leaves and Sam joins at 00:30. Supply the skipper's whole-sheet participation once as explicit timestamps and once as legacy wall times.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-13-02-01"></a>UJ-13-02-01 | Open Split and inspect the crew change suggestions in both fixture variants. | One row at July 5 00:30 UTC+05:30 lists Alex leaving and Sam joining. Neither variant invents a skipper change. | Unit + UI |
| <a id="uj-13-02-02"></a>UJ-13-02-02 | Select the suggested change. Edit the time to 00:45 and preview, then restore 00:30 and preview again. | Both resulting turns appear after each edit. The input keeps UTC+05:30 and the preview uses the sheet-local dates. | E2E |
| <a id="uj-13-02-03"></a>UJ-13-02-03 | Apply the split at 00:30 and expand both turn cards. | Both turns reference the same sheet. The first includes Alex and the skipper, 10 NM and 150 recorded minutes. The second includes Sam and the skipper, 20 NM and 210 recorded minutes. The mileage has no estimate marker because the boundary matches a timed entry. | E2E + unit |
| <a id="uj-13-02-04"></a>UJ-13-02-04 | Inspect the main list, then open each turn's filtered list and the three crew profiles. Compare the dashboard totals. | The main list shows the sheet once. Each filtered list reports its own portion totals. Alex and Sam see one turn each, the skipper sees two turns and one distinct sheet, and the dashboard totals 30 NM and 360 recorded minutes. | E2E + unit |
| <a id="uj-13-02-05"></a>UJ-13-02-05 | Filter the earlier turn to the day of a separate later-only portion using a fixture whose split is exactly at local midnight. | The later-only date contributes no rows or totals to the earlier turn. The boundary instant belongs to the later interval. | Unit + UI |
| <a id="uj-13-02-06"></a>UJ-13-02-06 | In a fresh fixture at UTC+05:30, add a crew member using the default assignment times. In separate runs record just one early departure or just one late arrival. | Default times retain the sheet offset and create no false change. Each lone departure or arrival yields a suggestion naming the member even though the rest of the roster stays aboard. | UI + unit |

<a id="uj-13-03"></a>
### UJ-13-03 · Estimates, correction rejection and invalidation

Use a single 08:00–12:00 sailing sheet with a 0 NM entry at 08:00 and 20 NM at 12:00. Split at 10:00 with no entry at the boundary. Seed uncertain crew timing and movement evidence in separate variants to isolate each estimate category.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-13-03-01"></a>UJ-13-03-01 | Inspect the two portions immediately after splitting. Repeat with each estimate category isolated. | Interpolated mileage is 10 NM per portion. Crew, mileage and time markers appear independently where the corresponding data was estimated. Combined mileage is 20 NM and recorded duration is 240 minutes. | Unit + UI |
| <a id="uj-13-03-02"></a>UJ-13-03-02 | Submit independent correction attempts with a negative mileage, total mileage summing to 19 NM, a missing portion, or crew assigned who are absent from the sheet. | Each update is rejected. A fresh read shows the same revision, portions and correction state. | Unit + API |
| <a id="uj-13-03-03"></a>UJ-13-03-03 | Correct the split to 8 and 12 NM, adjusting both total and sailing mileage while conserving every other metric. Save and reload, then edit only the sheet remark. | The saved correction survives both actions and clears the markers for corrected quantities. The turn totals still sum to the sheet totals. | Integration + UI |
| <a id="uj-13-03-04"></a>UJ-13-03-04 | Change the last log reading from 20 to 24 NM and reopen Turns. Repeat separately after a movement-threshold change. | Source changes invalidate the applicable correction and request review. With the changed reading, the recalculated portions sum to 24 NM; stale 8/12 values are no longer applied. | Integration + UI |

<a id="uj-13-04"></a>
### UJ-13-04 · Owner decisions, invalid operations and persistence

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-13-04-01"></a>UJ-13-04-01 | Rename the earlier turn, adjust an existing boundary within a shared sheet and reload. Edit a contributing sheet title, then merge with the next turn under a new name and add a dated sheet. | Boundary adjustment keeps both IDs and manual names. The source title edit leaves the manual name intact. The saved merge and chosen name survive the later sheet save. | E2E + integration |
| <a id="uj-13-04-02"></a>UJ-13-04-02 | With three turns, attempt a merge between the first and third. Attempt a split exactly at a turn's start and a boundary adjustment outside its two neighboring turns. | Each action is rejected without changing the saved revision or interval definitions. | Unit + API |
| <a id="uj-13-04-03"></a>UJ-13-04-03 | Read revision R in two sessions for one owner. Rename using R in one session and submit another mutation with R in the other. Refresh and retry with the current revision. | The stale operation returns 409 with revision_conflict, the first save remains visible, and the valid retry succeeds. | API + integration |
| <a id="uj-13-04-04"></a>UJ-13-04-04 | Export a logbook with a manual split, merge, name and current correction. Import into a clean fixture for the same owner, and run a separate import of a legacy file without turn metadata. | Restored grouping, names and valid corrections match the export. The legacy import derives turns from the dated sheets. | SQLite/PostgreSQL integration |
| <a id="uj-13-04-05"></a>UJ-13-04-05 | Copy a shared sheet into a second account with a different grouping. Open Turns in each account. | The copy participates in the recipient's grouping and the source owner's turn definitions remain unchanged. | Integration |

<a id="uj-14"></a>
## UJ-14 · Focused checks for the other major features

Run each procedure with independent fixtures. These checks extend the connected journey where a successful save alone cannot establish the expected behavior.


<a id="uj-14-01"></a>
### UJ-14-01 · Authentication and session lifecycle

Use two signed-in browser contexts for one verified skipper and a third context for a different account. Record each account's sheet IDs.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-01-01"></a>UJ-14-01-01 | Sign out from the first skipper context, then reload a private module in both skipper contexts. | The signed-out context goes to login. The other session can still read the skipper's sheets. | E2E |
| <a id="uj-14-01-02"></a>UJ-14-01-02 | Change the skipper's password in the surviving context. Reuse a cookie captured before the change to read /api/profile and /api/logbook. | Both authenticated reads reject the old session. The independent account's session still works. | Integration + API |
| <a id="uj-14-01-03"></a>UJ-14-01-03 | Open a private sheet URL in the signed-out browser. Sign in with the replacement password and reopen the original URL. | The browser redirects to login. The original sheet is accessible after signing in. The old password fails in a fresh context. | E2E |

<a id="uj-14-02"></a>
### UJ-14-02 · Onboarding evidence and account preferences

Start with a new account and no manual task completions. Use two browser contexts for the same account.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-02-01"></a>UJ-14-02-01 | Visit Compliance and return to onboarding. With the default light theme and full navigation, inspect the task list. | The compliance task is complete and Personalize view is pending. | E2E |
| <a id="uj-14-02-02"></a>UJ-14-02-02 | Select dark theme, reload in the other signed-in context, then restore the light theme with full navigation. | The other context initially shows dark and Personalize view complete. Returning to both defaults makes automatic personalization pending again. | E2E |
| <a id="uj-14-02-03"></a>UJ-14-02-03 | Use a fixture sheet with a 14:05 local timestamp at UTC+02:00. Switch between 24-hour and 12-hour time preferences and reopen the sheet. | The timestamp renders as 14:05 and 2:05 PM respectively. The saved timestamp and its UTC offset are identical before and after. | UI + unit |

<a id="uj-14-03"></a>
### UJ-14-03 · Primary crew and referenced boat lifecycle

Use two boats, one active sheet assigned to Boat A, the primary skipper and a distinct navigator. Record the sheet's boat and crew IDs before making changes.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-03-01"></a>UJ-14-03-01 | Open the primary crew profile and inspect the remove control. Then open New crew without saving. | Primary crew removal is disabled. Opening a blank form leaves the primary profile and existing assignments intact. | UI |
| <a id="uj-14-03-02"></a>UJ-14-03-02 | Assign the navigator to the active sheet, setting explicit embarkation and disembarkation times. Reload the sheet and inspect Crew manager. | The navigator is listed once on the sheet with the entered times. The crew profile shows the associated sheet and its Delete button is disabled. | E2E |
| <a id="uj-14-03-03"></a>UJ-14-03-03 | Attempt to delete Boat A using its current revision while the sheet still references it. | The response is 409 with referenced_boat_deleted. Boat A and the sheet's boat assignment are unchanged. | API |
| <a id="uj-14-03-04"></a>UJ-14-03-04 | Archive Boat A and open New sheet. Attempt a create against Boat A through the sheet API. Reopen the original sheet. | Boat A is absent from the new-sheet selector. The API returns 409 with archived_boat_for_new_sheet. The original sheet still shows Boat A. | E2E + API |

<a id="uj-14-04"></a>
### UJ-14-04 · Manual sheet locking and incomplete imported data

Seed a draft with one complete line and one imported line missing longitude. Use a known valid longitude of 5.65° E.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-04-01"></a>UJ-14-04-01 | Open the draft and inspect the incomplete-data alert. Attempt to lock the sheet. | The app identifies missing required line data and keeps the sheet in Draft. | UI |
| <a id="uj-14-04-02"></a>UJ-14-04-02 | Submit a focused sheet update with status Locked and the current revision while the imported line is incomplete. | The response is 400 with invalid_payload. A fresh read shows the original Draft status, revision and rows. | API |
| <a id="uj-14-04-03"></a>UJ-14-04-03 | Edit only the incomplete row, fill longitude and save. Lock the sheet and reload. | The warning clears, the longitude persists and the sheet reloads as Locked with row-edit actions unavailable. | E2E |

<a id="uj-14-05"></a>
### UJ-14-05 · Scanner input, recoverable data and review

Use a registered skipper, an active boat, a supported fixture image and a mocked scanner provider. Record the sheet count before each independent attempt.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-05-01"></a>UJ-14-05-01 | Submit valid scan context with no image files. Repeat with a non-image file. Count calls to the provider stub. | Responses are 400 missing_files and 415 unsupported_file_type respectively. Neither request calls the provider or creates a draft. | API |
| <a id="uj-14-05-02"></a>UJ-14-05-02 | Submit a valid image while the stub returns no readable content. Read the sheet list. | The response is 422 with no_readable_logbook_data. No draft or row is created. | API + integration |
| <a id="uj-14-05-03"></a>UJ-14-05-03 | Retry with extraction containing a recognizable title and one row missing longitude. Open the resulting sheet. | Exactly one scanner draft is created, the recognized data is visible, and the row displays a warning for its missing longitude. | Integration + UI |
| <a id="uj-14-05-04"></a>UJ-14-05-04 | Supply longitude, save and reload. Compare the draft with the scan fixture. | The corrected field persists, its warning clears, and other extracted values stay intact. | E2E |

<a id="uj-14-06"></a>
### UJ-14-06 · Sharing audience limits and independent copies

Use a verified viewer, an anonymous reader, and a source sheet with distinct markers in remarks, crew and log lines. Use the saved URL throughout.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-06-01"></a>UJ-14-06-01 | Set master data to Public, then set skipper to Private and raise crew to Registered in the sharing form. | Skipper visibility is at least Registered after crew is raised. | UI + unit |
| <a id="uj-14-06-02"></a>UJ-14-06-02 | Lower master data from Public to Registered while log lines are Public. Save and reopen the settings. Read the share from both reader contexts. | Dependent sections are capped at Registered. The verified viewer can read permitted sections. The anonymous reader receives no sheet data. | UI + API |
| <a id="uj-14-06-03"></a>UJ-14-06-03 | Make the copy-required sections available and copy the sheet as the viewer. Change the copied draft's title and retrieve both sheets. | The viewer owns a distinct draft. The source title and source sheet data remain intact. | API |

<a id="uj-14-07"></a>
### UJ-14-07 · License eligibility and manual checklist boundaries

Track the Swiss sailing license (ch-hochseeausweis-sail) and set July 5, 2026 as the theory-exam reference date. Seed sailing-boat passages of 20 NM on July 4 and 30 NM on July 5, and a motor-boat passage of 40 NM on July 5.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-07-01"></a>UJ-14-07-01 | Open the checklist and compare Miles on sailing boats with the after-theory-exam mileage requirement. | The first shows 50 NM achieved and 950 NM remaining. The second shows 30 NM achieved and 670 NM remaining. Motor-boat mileage contributes to neither total. | Unit + UI |
| <a id="uj-14-07-02"></a>UJ-14-07-02 | Submit manual-requirement completion for the automatic mileage requirement ch-7-a-2-2. | The response is 400. The completion list and calculated mileage stay unchanged. | API |
| <a id="uj-14-07-03"></a>UJ-14-07-03 | Mark a genuine manual requirement complete and reload. Uncheck it and reload again. | Each manual state persists and both automatic mileage values remain unchanged. | E2E |

<a id="uj-14-08"></a>
### UJ-14-08 · Account deletion across sessions and shares

Use two live sessions for the owner and a separate verified viewer. Publish two owner sheets and record both public URLs. Give the viewer independent logbook data.

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-14-08-01"></a>UJ-14-08-01 | Delete the account in the first owner session with the correct password and exact DELETE confirmation. Reload a private sheet in the second session. | The second session can no longer read the account or its private sheet. | E2E + integration |
| <a id="uj-14-08-02"></a>UJ-14-08-02 | Open both recorded URLs in fresh anonymous and verified viewer contexts and read their shared API resources. | All four views show the unavailable state and each corresponding API read returns 404 without sheet data. | API + E2E |
| <a id="uj-14-08-03"></a>UJ-14-08-03 | Read the viewer's independent data and inspect the disposable database for the deleted owner's sheets and tracked licenses. | Viewer data remains accessible. The deleted owner's sheets and license records are absent. | Integration |

<a id="uj-15"></a>
## UJ-15 · Historical regressions

Run each case independently. These cases come from confirmed fixes in the issue, PR and commit history. Reuse existing coverage where it asserts the same trigger and result.


<a id="uj-15-01"></a>
### UJ-15-01 · New forms inherit the previous entity

[Issue #481](https://github.com/ultimate/ultilog/issues/481), [fix PR #486](https://github.com/ultimate/ultilog/pull/486). Reuse [form navigation E2E](../tests/e2e/form-navigation.spec.ts).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-01-01"></a>UJ-15-01-01 | Open a saved boat with a linked sheet, then select New boat. Repeat after opening a saved crew member. | Each new form opens blank and displays no prior entity's sheet list, deletion warning or destructive actions. | E2E |
| <a id="uj-15-01-02"></a>UJ-15-01-02 | Refresh each create URL and use Back and Forward between saved and creation routes. | The form for each route shows the matching entity or a fresh draft. The original assignments and IDs stay intact. | E2E |

<a id="uj-15-02"></a>
### UJ-15-02 · New-sheet cancellation and draft isolation

[Issue #377](https://github.com/ultimate/ultilog/issues/377), [fix PR #486](https://github.com/ultimate/ultilog/pull/486). Reuse [form navigation E2E](../tests/e2e/form-navigation.spec.ts).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-02-01"></a>UJ-15-02-01 | Open New sheet and cancel it. Open an existing sheet with recorded lines. Repeat using browser Back from the create route. | The saved sheet displays its full detail and lines each time. The create form is gone. | E2E |
| <a id="uj-15-02-02"></a>UJ-15-02-02 | Start an unsaved line on Sheet A, open Sheet B and return via browser history. | The draft does not appear on Sheet B. Returning to Sheet A restores only its own draft. | E2E |

<a id="uj-15-03"></a>
### UJ-15-03 · Overlapping line saves and assignment replacement

[Fix PR #457](https://github.com/ultimate/ultilog/pull/457), [line-save commit](https://github.com/ultimate/ultilog/commit/e4cb711), [SQLite crew replacement commit](https://github.com/ultimate/ultilog/commit/6790892).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-03-01"></a>UJ-15-03-01 | Delay a new-row save response, edit that row while it is pending and save again. Release the response and reload. | There is one persisted row for the draft, with the latest value and no duplicate editor. | E2E + integration |
| <a id="uj-15-03-02"></a>UJ-15-03-02 | On SQLite, replace a sheet's assignments from skipper/Alex to Sam/skipper and then clear them using distinct fixture IDs. Read the other owner's sheet after each change. | The saved list matches each submitted order and ends empty. The other owner's assignments remain intact. | Integration |

<a id="uj-15-04"></a>
### UJ-15-04 · Menu language reverts after an unrelated preference save

[Issue #456](https://github.com/ultimate/ultilog/issues/456), [fix PR #455](https://github.com/ultimate/ultilog/pull/455), [preference race fix](https://github.com/ultimate/ultilog/commit/33949b1).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-04-01"></a>UJ-15-04-01 | With English saved, switch to German from the desktop menu. Open Profile, change an unrelated preference and reload. Repeat at mobile width. | Both selectors show German. The unrelated preference saves and the UI remains German after reload. | E2E |
| <a id="uj-15-04-02"></a>UJ-15-04-02 | Control the profile response timing so an older profile response arrives after the menu language changes. | The older response cannot replace the newer selection. On an actual failed language save, the UI restores the last saved language. | UI |

<a id="uj-15-05"></a>
### UJ-15-05 · Scanner warning acknowledgment on touch

[Fix commit](https://github.com/ultimate/ultilog/commit/df9865b). Reuse [scanner E2E](../tests/e2e/logbook-scanner.spec.ts).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-05-01"></a>UJ-15-05-01 | Use a touch viewport and a deterministic scanner draft with one active field warning. Tap the highlighted cell and select Acknowledge in the tooltip. | The tooltip action works, the active count becomes zero and the normal highlight disappears. | UI |
| <a id="uj-15-05-02"></a>UJ-15-05-02 | Enable Show acknowledged warnings, tap the same field and select Mark as unacknowledged. | The warning is active again, its highlight returns and the underlying line count and values stay intact. | UI |

<a id="uj-15-06"></a>
### UJ-15-06 · Logsheet date boundaries and filtered map

[Issue #407](https://github.com/ultimate/ultilog/issues/407), [fix PR #432](https://github.com/ultimate/ultilog/pull/432), [filter fix commit](https://github.com/ultimate/ultilog/commit/627b0e6).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-06-01"></a>UJ-15-06-01 | Use a From and To date of July 5 with a passage overlapping local midnight, a July 5 daytime passage and a July 6-only passage. Inspect the result list and fullscreen map. | The overlapping and daytime passages appear in both surfaces. The July 6-only passage appears in neither. | UI + unit |
| <a id="uj-15-06-02"></a>UJ-15-06-02 | On a later page, enter a reversed date range, correct it and then clear the date filter. | The reversed range shows validation. The corrected range starts at page one. Clearing restores all dates under the remaining filters. | UI |

<a id="uj-15-07"></a>
### UJ-15-07 · Share embed color picker crash

[Fix PR #369](https://github.com/ultimate/ultilog/pull/369), [color picker fix commit](https://github.com/ultimate/ultilog/commit/c7d5427). Reuse [embed builder test](../tests/app/components-embed-code-builder.test.tsx).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-07-01"></a>UJ-15-07-01 | Open embed configuration for a public sheet. Set one color to #112233 and a second color to #ddeeff. Open the generated preview. | The builder remains usable. The generated URL contains embed mode and both selected colors, and the preview renders the shared sheet with the selected theme. | UI |

<a id="uj-15-08"></a>
### UJ-15-08 · Print remarks and mobile route map

[Issue #381](https://github.com/ultimate/ultilog/issues/381), [fix PR #359](https://github.com/ultimate/ultilog/pull/359), [map and print fix commit](https://github.com/ultimate/ultilog/commit/d3ff19a).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-08-01"></a>UJ-15-08-01 | Open a sheet with a distinctive sheet-level remark and a two-point route at mobile width. Open its print view. | The route map stays usable within the viewport. The sheet-level remark appears in the print layout. | UI |

<a id="uj-15-09"></a>
### UJ-15-09 · License date editing and vessel-based counts

[Fix PR #479](https://github.com/ultimate/ultilog/pull/479), [date and mileage fix commit](https://github.com/ultimate/ultilog/commit/130c97a). Extend [UJ-14-07](#uj-14-07).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-09-01"></a>UJ-15-09-01 | Enter a theory-exam date through the preference-aware control, commit it, reload, then clear the date and reload again with a frozen clock. | The date survives the first reload. Clearing persists a null reference date and restores the effective today fallback. | UI + API |
| <a id="uj-15-09-02"></a>UJ-15-09-02 | Add motor-propelled mileage on a sailing vessel and sailing-propelled mileage on a motor vessel to the fixture. | For the Swiss sailing vessel requirement, the first miles count and the second do not. Propulsion and registered boat type are evaluated separately. | Unit |

<a id="uj-15-10"></a>
### UJ-15-10 · Crew list arrival at midnight

[Fix commit](https://github.com/ultimate/ultilog/commit/de0c8ee).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-10-01"></a>UJ-15-10-01 | Open the profile of a crew member on a sheet from July 4 at 19:00 to July 5 at 00:00 local time. Compare with an otherwise identical fixture ending at 00:01. | The first range is displayed as July 4 only. The second range includes July 5. Neither display changes the stored timestamps. | UI |

<a id="uj-15-11"></a>
### UJ-15-11 · Legacy crew field read and resave

[Fix commit](https://github.com/ultimate/ultilog/commit/dcbfb78). Reuse [crew repository test](../tests/app/lib/repositories/crew-repository.test.ts).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-11-01"></a>UJ-15-11-01 | Seed a synthetic legacy crew assignment with a double-encrypted name under the fixture owner's test key, then open the sheet. | The returned name is readable plaintext and refers to the same crew assignment. | Integration |
| <a id="uj-15-11-02"></a>UJ-15-11-02 | Resave the assignment and read it again. | The name remains identical and the stored name needs only one decryption to recover the fixture value. | Integration |

<a id="uj-15-12"></a>
### UJ-15-12 · Turns regression provenance

[Turn grouping and local-time fix](https://github.com/ultimate/ultilog/commit/860321c), [PR #493](https://github.com/ultimate/ultilog/pull/493). Reuse [Turns E2E](../tests/e2e/turns.spec.ts).

| Step | Action | Expected result | Level |
| --- | --- | --- | --- |
| <a id="uj-15-12-01"></a>UJ-15-12-01 | Exercise the fractional-offset split preview and crew changeover in UJ-13-02 with a browser in UTC. Open the filtered list for each turn. | Both preview results retain the sheet offset. The shared sheet has one row in the unfiltered list and each filtered view includes only its allocated portion. | E2E |

## Existing tests to reuse

- [Authenticated persistence](../tests/e2e/authenticated-persistence.spec.ts) covers parts of login, onboarding entry, crew, boats and manual sheet persistence. Reuse the form and persistence patterns for UJ-01 and UJ-04–06.
- [Technical log](../tests/e2e/technical-log.spec.ts), [overview map](../tests/e2e/logbook-overview-map.spec.ts) and [printing](../tests/e2e/logbook-printing.spec.ts) provide focused checks for UJ-05–06.
- [Scanner browser spec](../tests/e2e/logbook-scanner.spec.ts), [scanner route tests](../tests/app/api/logbook-scanner-route.test.ts) and [scanner fixtures](../tests/fixtures/logbook-scanner/README.md) provide mocks and assertions for UJ-07 and UJ-12-05.
- [Profile](../tests/app/api/profile-route.test.ts), [email verification](../tests/app/api/email-verification-route.test.ts), [sharing](../tests/app/api/shared-logbooks-route.test.ts) and [compliance](../tests/app/api/compliance-route.test.ts) route tests are starting points for the focused checks.

The planned coverage is complete when the connected journey passes from registration to share removal, each focused case has a passing implementation, and test names or source comments reference the applicable step IDs.
