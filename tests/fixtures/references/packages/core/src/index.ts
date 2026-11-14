export interface User {
  id: string;
  name: string;
}
export function greet(u: User): string {
  return `Hello ${u.name}`;
}
