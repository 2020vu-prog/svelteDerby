# EntityFactory Override Context

`EntityFactory` accepts `propOverrides` that are copied into every entity before
the concrete entity type is selected. The overrides are request or workflow
context, not user payload. They keep entity builders small while still applying
common DynamoDB fields such as `orgId`, `orgIz`, `by`, `byH`, and `TTL`.

## Common Overrides

- `orgId`: event-scoped DynamoDB partition prefix.
- `orgIz`: org index used by org-scoped records such as `OrgConfig` and
  `OrgPerm`.
- `by`: actor stored on created/updated records.
- `byEmail`: actor email used only to derive `byH`; it is intentionally not
  copied onto entity JSON.
- `TTL`: default event expiration applied to event-scoped records.

## Call Sites That Override EntityFactory

### `apiGatewayHandler`

Creates the default request factory from the authenticated request:

- `orgId` comes from the route body/query/event.
- `by` comes from the Cognito username, falling back to email.
- `byEmail` comes from the decoded JWT email and is used to populate `byH`.
- `TTL` comes from the active event config.

This is the normal factory for most event-scoped writes.

### `addOrg` and `updateOrg`

Temporarily replace the request factory with one scoped to the org being
created or updated:

- preserves `byEmail` so `byH` can still be derived
- sets `orgIz` to the org being written
- removes `orgId` and `TTL`, so org records don't expire with an event

`addOrg` writes the `OrgConfig` and the first power user's `OrgPerm` together.

### `addEventConfig`

Replaces the request factory after the event TTL has been calculated:

- sets `orgId` to the new event id
- preserves `by`
- preserves `byEmail`
- sets `TTL` to the new event TTL

This makes subsequent new-event writes use the new event context instead of any
prior request context.

### `addOrgUser`

Uses a temporary factory for the `OrgPerm` write:

- sets `orgIz` to the org permission scope
- preserves `by`
- intentionally does not use event `orgId`/`TTL` for the OrgPerm write

After the OrgPerm is written, `refreshUserDisplayNamesFromOrgPerm` creates
event-scoped `UserDisplayName` records for the active `orgId`.

### Timer SNS Handlers

Timer update paths rebuild the factory from timer-provided context before
writing derived race records:

- `snsApplyPbFinishBlock`
- `applyTimerHandler`

These paths use timer payload fields such as `orgId`, `by`, and `TTL` because
they do not originate from the normal API Gateway request setup.

### Archive Processing

`ArchiveUtils.processExpiringEventConfig` uses `new EntityFactory({})` while
updating archived event configs. It works from already-loaded entities and does
not have a current user/request context.

### Read/Unmarshal Helpers

`DdbUtils` creates `new EntityFactory({})` for read paths such as exact key
queries and query result unmarshalling. Read paths should reconstruct stored
records without injecting request context.

### Announcement Formatting

`AnnounceResults` creates `new EntityFactory({})` while formatting records that
already exist. It should not add write context.

## Copy Helper

`copyWith` creates a new factory by preserving current overrides and replacing
only the supplied fields:

```js
copyWith(propOverrides = {}) {
    const copyOverrides = { ...this.propOverrides };
    for (const [overrideKey, value] of Object.entries(propOverrides)) {
        if (value === undefined) {
            delete copyOverrides[overrideKey];
        } else {
            copyOverrides[overrideKey] = value;
        }
    }
    return new EntityFactory(copyOverrides);
}
```

This is appropriate when a call site needs the same request context with a small
scope change, such as changing `orgIz` for `addOrg` or changing `orgId`
and `TTL` for `addEventConfig`.

Passing `undefined` deletes an inherited override:

```js
entityFactory.copyWith({ TTL: undefined, byEmail: undefined });
```

Use it carefully. Some temporary factories intentionally do not inherit every
field. For example, the `addOrgUser` OrgPerm factory uses `copyWith` while
explicitly deleting inherited event `orgId` and `TTL`, but preserving `byEmail`
so OrgPerm records still get `byH`.

Current class-key expectations are covered by `backend/test/entityFactory.test.js`.
