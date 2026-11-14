export type Join21<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join21<R, S>}` : "";
export type Sample21 = Join21<["a21", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample21: Sample21;
