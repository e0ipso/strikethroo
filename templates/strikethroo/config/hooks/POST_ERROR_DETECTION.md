# POST_ERROR_DETECTION Hook

## Task Execution Error Handling

If task execution fails, report which task failed and why, and ask the user to
check the task requirements before trying again.

## Validation Gate Failure Handling

#### Validation Gate Failures
If validation gates fail:
1. Document which specific validations failed
2. Identify which tasks may have caused the failure
3. Generate remediation plan
4. Re-execute affected tasks after fixes
5. Re-run validation gates
6. If errors persist, escalate to the user
