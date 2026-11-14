export type Join14<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join14<R, S>}` : "";
export type Sample14 = Join14<["a14", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample14: Sample14;
