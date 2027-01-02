# Accessibility checks: dataset editing flow

Scope: Evaluation Studio (`/studio/evaluate`), Datasets tab (issue #5).

## Keyboard-only

| Step | Expected |
| --- | --- |
| Arrow / Home / End on either tab list | Moves to and selects the tab |
| Create a dataset | Controls reachable, focus visible |
| Add case | Focus moves to the new case's Name field |
| Type in Name | Focus stays in the field |
| Enter in "Must contain" / "Must not contain" | Adds a chip |
| Remove a chip | Focus returns to that chip input |
| Save | Focus stays on the button |
| Delete a case | Focus moves to a neighbouring case, or to Add case |
| Delete a dataset, then Keep | Focus goes to Keep, then back to Delete |
| Confirm delete | Focus moves to dataset search |

## Screen reader

Expected announcements: notices (created, saved, imported, errors), search
result count, the dataset being edited, save validation messages and
"Cases copied to clipboard". Repeated library buttons include the dataset name.