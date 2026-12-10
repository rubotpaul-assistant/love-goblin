/** Return the application's greeting. */
export function greeting(): string {
  return "Hello from love-goblin!";
}

/** Print the application's greeting. */
export function main(): void {
  console.log(greeting());
}

export * from "./database";
export * from "./companion";
export * from "./domain";
export * from "./http";
export * from "./mcp";
