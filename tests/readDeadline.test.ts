import test from "node:test";
import assert from "node:assert/strict";
import {readWithin} from "../src/readDeadline";

test("an unanswered status RPC releases the polling gate and ignores a late reply",async()=>{
  let release!:(s:string)=>void;
  const pending=new Promise<string>(resolve=>{release=resolve});
  await assert.rejects(readWithin(pending,20,"OptiScaler"),/OptiScaler/);
  const next=await readWithin(Promise.resolve("fresh"),200,"OptiScaler");
  release("stale");
  assert.equal(next,"fresh");
});
test("failed reads retain the original backend error",async()=>{
  await assert.rejects(readWithin(Promise.reject(Error("offline")),200,"status"),/offline/);
});
