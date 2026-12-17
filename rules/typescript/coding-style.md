---
paths:
  - "**/*.ts"
  - "**/*.tsx"
  - "**/*.js"
---
# TypeScript/JavaScript Coding Style

> Extends [common/coding-style.md](../common/coding-style.md)

## Types and Interfaces

- Use `interface` for object shapes
- Use `type` for unions, mapped types
- Prefer string literal unions over `enum`
- Avoid `any`, use `unknown` + narrow

```typescript
interface User {
  id: string
  email: string
}

type UserRole = 'admin' | 'member'
type UserWithRole = User & { role: UserRole }
```

## Component Props (Preact / Vue / TSX)

- Define component props with named `interface`
- Type callback props explicitly and keep event payloads narrow

```typescript
interface UserCardProps {
  user: User
  onSelect: (id: string) => void
}
```

## Immutability

Use spread operator for updates:

```typescript
function updateUser(user: Readonly<User>, name: string): User {
  return { ...user, name }
}
```

## Error Handling

Use async/await with try-catch:

```typescript
async function loadUser(id: string): Promise<User> {
  try {
    return await api.getUser(id)
  } catch (error: unknown) {
    if (error instanceof Error) throw new Error(error.message)
    throw new Error('Unexpected error')
  }
}
```

## Console.log

- No console.log in production
- Use proper logging libraries
