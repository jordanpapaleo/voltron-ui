export declare const BOOTSTRAP_HINT: string;
export declare function decide(state: {
  distBuilt: boolean;
  viteInstalled: boolean;
}): "skip" | "build" | "fail";
