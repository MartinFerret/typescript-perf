export type Join23<T extends string[], S extends string> = T extends [infer H extends string, ...infer R extends string[]] ? R["length"] extends 0 ? H : `${H}${S}${Join23<R, S>}` : "";
export type Sample23 = Join23<["a23", "b", "c", "d", "e", "f", "g", "h"], "-">;
export declare const sample23: Sample23;
