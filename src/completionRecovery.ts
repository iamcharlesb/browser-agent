import { envInteger } from "./runtimeConfig";

/** One recovery budget shared by all completion paths, independent of model or mode. */
export class CompletionRecovery {
  readonly limit: number;
  rejections = 0;
  private readonly receipts = new Set<string>();
  constructor(limit=envInteger("BROWSER_AGENT_COMPLETION_RECHECKS",2,1,10)) { this.limit=limit; }
  retry(): boolean {
    if(this.rejections>=this.limit)return false;
    this.rejections++;
    return true;
  }
  observe(receipt:string):void {
    if(this.receipts.has(receipt))return;
    this.receipts.add(receipt);
    this.rejections=0;
  }
}
