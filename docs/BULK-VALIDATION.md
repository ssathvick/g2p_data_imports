# Handling duplicate records and spelling errors in OpenG2P Data Imports

**Technical proposal for Winverve and Ooru, 14 December 2026**

**Status** — Design for review. The current implementation and the proposed enhancements are distinguished below.

## Recommended decision

Build validation into the Data Imports portal. Show staff the number of affected rows and the number of decisions they need to make. Let them resolve a group of identical submissions once. Hold conflicting records for review. When an approved row reaches the Registry, check it against existing registrations, including records entered by hand.

The import question is “Did this submission repeat a reference or contain invalid data?” The Registry question is “Does this person already have a record, and what action should we take?” A spelling similarity alone cannot settle either question.

## What the meeting established

Times refer to the 14 December meeting recording, not the shorter presentation video. The recording is intentionally excluded.

| Meeting time | Discussion and follow-up |
| --- | --- |
| 08:30–13:30 | The walkthrough showed staff roles, file validation and exclusion of a duplicate. The earlier narrated rehearsal described completed receipts. |
| 13:59–16:31 | Participants requested a separate portal integrated with the Master Beneficiary Registry. Configurable approval was suggested. An approval bypass still requires a policy decision. |
| 17:03–20:33 | The team raised the burden of checking hundreds of duplicates and asked how to deal with spelling mistakes such as “Lajos” for “Lagos”. Splitting clean and review rows was discussed. |
| 21:04–23:51 | Participants discussed match percentages, very large files, summaries, exports and correction. Ten million rows was a scale scenario, not a demonstrated throughput result. |
| 24:28–28:00 | The preferred split was exact ID matching during import, validation inside Data Imports and broader identity matching in the Registry. A National Identification Number (NIN) was one suggested key. |
| 28:28–32:17 | The receiving team reported existing ID checks and an outstanding review and authorisation workflow. The next step was to demonstrate that workflow before refining the user interface. |

## What exists and what still needs engineering

| Capability | Reference implementation | Proposed change |
| --- | --- | --- |
| Input | [File reader](../registry-ui-source/src/features/data-imports/read-file.ts) accepts structured CSV and the first XLSX sheet. Limits are 2 MiB, 1,000 rows, 40 columns and 500 characters per cell. | Stream larger files into an isolated staging area with resumable jobs. |
| Validation | [Mapping](../registry-ui-source/src/features/data-imports/model.ts) checks required columns, required values and repeated mapped keys. It flags later occurrences. | Classify the entire group before release. Add versioned dictionaries, reason codes and group decisions. |
| Earlier transfers | [Store](../registry-ui-source/src/features/data-imports/store.ts) compares keys in earlier batches for the same source, register, template and key field. It distinguishes received, pending and uncertain records. | Index scoped keys and reserve them atomically across workers. Compare broader identities in the Registry. |
| Approval | The [reference API](../registry-ui-source/src/app/api/data-imports/route.ts) already separates submission from approval and supports return for correction. | Adapt the receiving team's authorisation flow, add bulk decisions and agree whether any sources qualify for exceptions. |
| Receipt | The [native adapter](../registry-ui-source/src/features/data-imports/native.ts) checks the queue, row log and save journal when supported. | Track each accepted partition and each subsequent registration outcome separately. |

A separate Git repository makes the code easier to review. A separate portal additionally needs its own application shell, login integration, APIs and deployment. See the [integration guide](INTEGRATION.md).

## Worked example from the meeting

Assume **2,000 input rows and 600 surplus copies**. Count the extra copies separately from the number of rows that belong to a repeated-ID group. The distinction changes the answer.

| Example group | Source rows | Ready for approval | Held for review | Proposed exclusions |
| --- | ---: | ---: | ---: | ---: |
| Valid singletons | 800 | 800 | 0 | 0 |
| 600 pairs, each with identical approved business fields | 1,200 | 600 | 0 | 600 |
| **Total after the reviewer accepts the group action** | **2,000** | **1,400** | **0** | **600** |

If “600 duplicates” instead means 600 rows in 300 identical pairs, there are 300 surplus copies and 1,700 potential survivors. If one pair in the first example disagrees on date of birth, hold both members of that pair. The totals become **1,399 ready + 2 held + 599 excluded = 2,000**. No member of a disputed group enters the ready set.

Display all four counts and the number of conflicting groups. A reviewer should preview the rule, inspect samples and confirm the affected set once. Exclusion preserves each original row, its reason and the retained row link.

## Validation rules and ownership

| Situation | Data Imports action | Registry action |
| --- | --- | --- |
| Missing identifier, duplicate header or invalid shape | Stop an unreadable file. Hold a recoverable row with a field error. Keep identifiers as strings, including leading zeroes. | Recheck the intake schema and required identifier rules before committing. |
| Same approved ID and same canonical business fields | Offer one retained representative and group the extra copies. Use the lowest source row only when all material fields agree. | Enforce idempotency and the applicable identifier uniqueness policy. |
| Same ID with conflicting name, birth date or locality | Hold every member. Show differences side by side and request evidence or a corrected submission. Never choose the most complete row automatically. | Route a potential update to an authorised reviewer. Keep prior values and provenance. |
| Previously submitted key | Reconcile a pending or uncertain receipt. For a saved row, distinguish a replay from a requested update. | Resolve against the current record and registration history, including other channels. |
| Different IDs with similar names | Allow otherwise valid rows through import review. Never deduplicate by spelling. | Generate candidates under the Registry's configured policy and refer uncertain matches for a decision. |
| Missing ID where alternate keys are allowed | Apply only a separately approved source policy. Never compare blanks as a single identity or manufacture a replacement ID. | Apply the approved alternate identity process or return for evidence. |

Use a key agreed for the register and event. For a person intake this might be an authorised NIN. For a benefit event the same person can legitimately recur in different periods. Define the event or period in that contract. Reuse of a person identifier alone must never discard legitimate repeat events.

### Spelling errors and reference data

1. Keep the original field, comparison value, dictionary version and accepted output. Apply only approved transformations. Do not strip meaningful punctuation from identifiers or personal names.
2. For geographical fields, consult the authorised location list with the parent geography and effective date. If staff enter **Lajos**, show **Lagos** as a suggestion only when the target field and parent geography support it. Ask the reviewer to confirm the official code. If there are several candidates, hold the value.
3. Allow a steward to approve a recurring correction for a specific source, field, parent and dictionary version. Preview the affected rows. Revalidate them after applying the correction and record the previous value. Do not globally replace every occurrence of a string.
4. Preserve personal names, scripts and diacritics. Refer an apparent misspelling in a person's name to the source owner. Use aliases or transliterations for Registry candidate retrieval only under an approved policy.

### Registry identity review

A person entered manually may never appear in the middleware's history. At registration, look up the identifier and retrieve a bounded set of plausible candidates using indexed attributes permitted for that register. Compare several independent fields and show their contributions and contradictory evidence. Common names, shared phones and missing dates need special treatment.

A 100% string match describes the compared text. It is not a probability of identity. Treat figures such as 60% and 70% raised at the meeting as examples. Before setting any thresholds, use adjudicated local examples to measure false merges, missed matches, review volume and outcomes across languages. Keep fuzzy matches subject to human review. A reviewer can link to an existing entry, approve a distinct registration, request correction or reject a proposed update. Any authorised merge needs an audit trail and a supported reversal process.

## The proposed staff workflow

1. **Receive.** Assign a job ID and pin source, destination, mapping, reference data and approval policy versions. Record the file digest and immutable row positions. Acknowledge a repeated request with its existing job ID.
2. **Validate.** Scan headers, lengths, character encoding, allowed values, dates and reference codes. Construct one exact comparison key per accepted source contract. Group across the full job and compare against active or completed prior transfers.
3. **Present a summary.** Show total rows, group counts, extra copies, invalid fields, ready rows and unresolved rows. Provide filters by reason and a side-by-side comparison for conflicting fields.
4. **Resolve.** Allow “keep one per identical group”, “return conflicting groups” and “export exceptions”. Bind each action to a specific selection, version and count. Require a reason for exclusions. Reject stale decisions and show what changed.
5. **Correct and revalidate.** Offer two CSVs or an Excel workbook with Ready and Review sheets. The review file carries a scoped row token, original line, group ID, error code, field and proposed correction. Mask unnecessary fields. Treat spreadsheet content as untrusted text and prevent formula execution. On reimport, validate the token, version and allowed columns. Recheck corrected rows against the whole job and previous transfers. Keep one authoritative batch history.
6. **Approve.** Keep independent approval as the default. Bind the decision to the exact ready-set digest and rule versions. Changes invalidate affected approvals. If partial release is permitted, create an immutable child batch for approved rows and keep the remainder on hold. Otherwise wait for the whole batch. Never send unresolved rows.
7. **Transfer and reconcile.** Map original row to child batch, document, native row number and receipt ID. Refresh an uncertain receipt before retrying. Retry only rows proven unsaved. Record registration decisions separately from intake.

## Scaling beyond the pilot

Do not simply increase the browser limit or process unrelated chunks independently. Matching across chunk boundaries is essential. The following is a proposed architecture for larger jobs.

- **Intake.** Stream the upload to restricted object storage. Validate type and size before processing. Prefer streamed CSV for large jobs. Cap workbook expansion and reject oversized spreadsheets with a conversion instruction. Avoid holding the entire workbook in the browser or API request.
- **Workers.** Use queued, checkpointed parsing jobs and a shared transactional staging store. Apply backpressure when the Registry is slow. Page results on the server. Stage rows under a unique job and row-number constraint.
- **Indexing.** Partition by a stable fingerprint of the scoped ID so all occurrences meet, including the first and last chunks. Use a keyed digest scoped to the tenant and policy, keep the key in a secret store and protect raw values separately. Validate exact equality before acting. Index the business key independently of the file or job ID. A file hash alone cannot detect a changed file containing repeated records.
- **Concurrency.** Reserve active key claims and create an outgoing transfer record in one transaction. Give each delivery a stable idempotency key. Reconcile lost acknowledgements against the original document. Keep separate identifiers for intake replay and legitimate versioned updates. Coordinate the reservation policy with native Registry constraints.
- **Large groups.** Aggregate by key and business-field fingerprint. Store the representative and count, then page group members on demand. A group of 100,000 copies should create one group review, not pairwise comparisons.
- **Operations.** Retain the input, decisions, transfer mapping and access events under an agreed retention policy. Restrict exports, encrypt storage and transport, mask logs and expire download links. Monitor queue age, time to validation, memory high-water mark, retries and unreconciled receipts. Stop new releases if counts diverge.

### Suggested data model for the extension

| Entity | Essential fields and invariant |
| --- | --- |
| Import job | Job ID, source, register, policy versions, digest, state and totals. One job per submission key. |
| Staged row | Job, source line, masked comparison reference, protected original, status and version. One final disposition per row per version. |
| Duplicate group | Scope, key digest, count, distinct payload count, retained row and resolution. An open conflict blocks all members. |
| Review event | Actor, action, reason, selected-set digest, row version and time. Preserve history when correcting. |
| Transfer item | Job, line, release version, document, native row, job status and registration outcome. A confirmed save cannot be blindly replayed. |

## Proposed acceptance tests

Run these in staging with synthetic data. The larger cases are targets for the extension.

| Test | Expected evidence |
| --- | --- |
| Three-row CSV and Excel examples | Row 3 flagged. After exclusion, approval and transfer, rows 2 and 4 reconcile to two saves. |
| 1,000 identical references | Current mapper reports 999 issue rows. Proposed summary shows one group and 999 surplus copies. |
| 2,000-row example with one conflicting pair | 1,399 ready, 2 held and 599 excluded. No unresolved group member is transmitted. |
| 5,000 rows with repeats across chunks | The same result regardless of chunk size or processing order. |
| Misspelled locality, same-name people and leading zeroes | A location suggestion needs confirmation. Distinct identifiers survive. No automatic name merge. |
| Manual registration already exists | Registry review detects the candidate even when the middleware has no earlier key claim. |
| Two operators, same keys, overlapping transfers | Only one active claim per eligible key. The second operator receives a conflict without another operator's private data. |
| Stale or altered correction file | Reject invalid tokens and stale edits. Previously approved rows cannot be changed silently. |
| Worker restart or partial receipt | Resume from a checkpoint, reconcile logged and saved positions, and show no duplicate native saves. |
| 100,000 repeats, then staged capacity runs toward 10 million | Verify bounded memory and group pagination. Agree throughput, review backlog, recovery and cost limits before claiming capacity. |

## Decisions for the next walkthrough

The middleware team should show submission, return, correction, independent approval or rejection and the authorisation checks in its own portal. The UX/UI review follows that demonstration. Confirm the permitted ID for each source, approval exceptions, partial-release policy, authoritative geography list, correction owner, Registry matching rules and expected daily volumes. Record the decision owner and test date for each open item.

For reproducible checks of the current logic, run the [isolated test suite](../tests/imports.test.mjs) as described in the [README](../README.md). The suite does not verify a live Registry, a new standalone deployment or the large-volume design.
