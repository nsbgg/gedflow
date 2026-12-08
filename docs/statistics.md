# Tree statistics

Open **Statistics** in the editor, or use **Open statistics page** to view the
saved tree at `/statistics`. Account tree details also show its statistics.
The page uses the same account access rules as the editor. Viewers see statistics
only for the redacted people they are allowed to access.

## Counts and ages

Counts distinguish living, deceased and unknown status. A person's Life status
choice can be Automatic, Living, Unknown or Deceased. Manual choices override
automatic age/death evidence. In automatic mode, birth more than 130 years ago
counts as deceased, and death/burial evidence indicates deceased. Otherwise a
valid birth date or year within 130 years counts as living. Missing, invalid or
future birth dates remain unknown. Legacy living/deceased flags stay supported.
The existing Death switch sets the same explicit Living/Deceased choice.

The total attained years and mean attained age use complete, valid, exact birth
dates. Living people are measured to today's local date. Deceased people require
an exact death date. Years are completed birthdays. A separate average lifespan
uses only deceased people with both exact dates. Year-only, approximate, future,
inconsistent or incomplete dates are excluded, with the included and excluded
counts available through the info control. No eligible data produces “Not available”.

## Families, generations and parent ages

Generations count people on the longest known parent-child chain across all
connected or disconnected families. An isolated person counts as one generation;
an empty tree has zero. A parent-child cycle makes this value unavailable.
Biological, adoptive, foster, step and custom parent-child facts are included;
guardianships and other connections are excluded.

Average known siblings includes all people, including those with no recorded
siblings. People sharing at least one parent are siblings, including half
siblings; a sibling counts only once even when both parents are shared or facts
are duplicated. Missing family records can lower this average.

Age at childbirth reports the mean, youngest and oldest completed age across
biological parent-child pairs, once per parent and child's birth. Untyped legacy
parent-child links are treated as biological. Other relationship subtypes and
guardianships are excluded. Both birth dates must be exact, complete and valid;
future child births and births on or before the parent's birth are excluded.
Life status is not needed. The info control shows the eligible pair count.
All these statistics use only people available to the current viewer.

Youngest and oldest parent results name all tied parents. Their info controls
show each matching birth, its date, the child's other recorded biological
parents and the parent's recorded children. Ages are calculated at that birth,
including zero for the newborn. Later births show “Not yet born”; missing exact
birth dates fall back to a known year or recognized month/year and show “about”
before the estimated age. Without a usable year they show “Age unknown”. This
fallback applies to relatives' context ages, including age at death, and does
not add estimated values to the exact-date averages or parent age records.
Invalid full dates, approximate dates and date ranges remain excluded.
Co-parents are taken from the child's biological
links, not from unrelated or later partnerships. The dates use German display
format without changing the stored dates.
Relatives with an exact death date before the birth are marked deceased, with
their age at death when both exact dates are known.

Named parents and relatives link to their person in the editor, carrying the
tree ID so account and guest trees stay separate. The editor waits for the
layout, centers the person and opens their details. Repeated links work after
closing the person editor. Family details use a non-modal popup with named links,
a close button, outside-click dismissal and Escape. ArrowDown or Tab from its
trigger enters the popup; its contents remain keyboard accessible.

The youngest-parent popup also lists later recorded child births in chronological
order, measured from the displayed birth. Exact dates show calendar years,
months and days; month ends and leap days clamp to the last valid day of the
target month. Partial-date intervals are labelled “About”; a known month is
retained in the estimate. An incomplete date is listed only if its entire
possible range falls after the displayed birth and on or before today.
Same-day births, future births and dates without usable ordering are excluded
from this later-birth list.

## Contributions and privacy

Owners and editors can see contributions from the account tree's recorded web
and MCP history. User IDs distinguish accounts with identical names. People
added counts each ID when first introduced, even if deleted later; restoring a
previous revision does not count the same person twice. Imported history and
baselines do not attribute work to their claimed authors. Older unrecorded work
cannot be reconstructed. Deleted accounts are grouped as former contributors.

Viewers, unrelated accounts and anonymous callers cannot read contribution
history. Guests have no verified account authors, so individual contribution
statistics are unavailable. Guest activity tracking, inactivity expiry and tab
closure cleanup remain active on the statistics page.
