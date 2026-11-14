# template-literal-union

**Pattern (typescript-perf why):** a very large union that relation checks spend time on.

## What it is

Template literal types multiply unions: `` `${A}-${B}-${C}` `` with 10 members each is a 1,000-member union. Assigning to it, or comparing it with another large union, can mean checking each member.

## How typescript-perf detects it

Both conditions must hold:

- **Types dump:** a union with at least 500 members, attached to a named declaration.
- **Trace:** at least 20 ms in `structuredTypeRelatedTo` events whose source or target is that union.

A big union that the checker never compares is not reported.

## Fix

- Accept `string` and validate at runtime, or use a branded string type.
- Split the union so that functions accept the part they need.
- Avoid relating two large unions to each other (e.g. in overloads or conditional types).
