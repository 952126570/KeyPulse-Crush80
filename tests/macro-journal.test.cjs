const { test } = require("node:test");
const assert = require("node:assert/strict");
const { macroJournal } = require("../via-app/src/device/macro-journal.ts");
const device = { vendorProductId: 839864456, protocol: 11 };
const before = { count: 2, size: 64, bytes: [65, 0, 0] },
  next = [66, 0, 0];
function fixture() {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  const journal = macroJournal(device, storage);
  const state = {
    active: true,
    bytes: [...before.bytes],
    writes: 0,
    marker: 0,
  };
  const io = {
    active: () => state.active,
    async read() {
      const bytes = Array(64).fill(0);
      bytes.splice(0, state.bytes.length, ...state.bytes);
      bytes[63] = state.marker;
      return { ...before, bytes };
    },
    async write(image) {
      assert.deepEqual(journal.get(), before);
      state.writes++;
      state.bytes = image.bytes.slice();
      state.marker = 0;
    },
  };
  return { data, storage, journal, state, io };
}
test("macro writes skip identical contents and delete recovery data only after verification", async () => {
  const { data, journal, state, io } = fixture();
  await journal.save(io, before, before.bytes);
  assert.equal(state.writes, 0);
  await journal.save(io, before, next);
  assert.equal(state.writes, 1);
  assert.deepEqual(state.bytes, next);
  assert.equal(data.size, 0);
});
test("macro preflight refuses conflicts, bad capacities, invalid markers and unavailable storage before reset", async () => {
  const { storage, journal, state, io } = fixture();
  state.bytes = next;
  await assert.rejects(journal.save(io, before, next), /已变化/);
  state.bytes = before.bytes;
  state.marker = 255;
  await assert.rejects(journal.save(io, before, next), /不完整/);
  state.marker = 0;
  await assert.rejects(
    journal.save(io, { ...before, size: 65 }, next),
    /已变化/,
  );
  for (const bytes of [[65, 0, 256, 0], [66, 1], Array(65).fill(0)])
    await assert.rejects(journal.save(io, before, bytes), /不完整/);
  storage.setItem = () => {
    throw Error("quota");
  };
  await assert.rejects(journal.save(io, before, next), /无法保存/);
  storage.setItem = () => {};
  await assert.rejects(journal.save(io, before, next), /无法保存/);
  assert.equal(state.writes, 0);
});
test("unconfirmed macro image survives reload without replay, explicit restore verifies target and bytes", async () => {
  const { data, storage, journal, state, io } = fixture();
  const bad = {
    ...io,
    async write(image) {
      await io.write(image);
      state.bytes[0] = 67;
    },
  };
  await assert.rejects(journal.save(bad, before, next), /未确认/);
  const again = macroJournal(device, storage);
  assert.deepEqual(again.get(), before);
  for (const other of [
    { ...device, protocol: 10 },
    { ...device, vendorProductId: 839864405 },
  ])
    assert.throws(() => macroJournal(other, storage).get(), /没有可用/);
  await assert.rejects(again.save(io, before, next), /上次/);
  await assert.rejects(again.restore(io, { ...before, bytes: next }), /变化/);
  await assert.rejects(
    again.restore(
      { ...io, read: async () => ({ ...(await io.read()), count: 3 }) },
      before,
    ),
    /不符/,
  );
  assert.equal(state.writes, 1);
  await assert.rejects(again.restore(bad, before), /未确认/);
  assert.equal(data.size, 1);
  await again.restore(io, before);
  assert.deepEqual(state.bytes, before.bytes);
  assert.equal(data.size, 0);
});
test("disconnect before or during macro write never causes automatic replay", async () => {
  const { data, journal, state, io } = fixture();
  state.active = false;
  await assert.rejects(journal.save(io, before, next), /切换/);
  assert.equal(data.size, 0);
  state.active = true;
  await assert.rejects(
    journal.save(
      {
        ...io,
        async write() {
          state.active = false;
          throw Error("disconnect");
        },
      },
      before,
      next,
    ),
    /未确认/,
  );
  await assert.rejects(journal.restore(io, before), /切换/);
  state.active = true;
  await journal.restore(io, before);
  assert.equal(state.writes, 0);
  assert.equal(data.size, 0);
});
test("incomplete marker and corrupt journal cannot pass verification", async () => {
  const { data, journal, state, io } = fixture();
  await assert.rejects(
    journal.save(
      {
        ...io,
        async write(image) {
          await io.write(image);
          state.marker = 255;
        },
      },
      before,
      next,
    ),
    /未确认/,
  );
  const [key] = data.keys();
  data.set(key, "{");
  await assert.rejects(journal.restore(io, before), /损坏/);
  data.set(key, JSON.stringify({ key: "wrong", before }));
  await assert.rejects(journal.restore(io, before), /不符/);
  assert.equal(state.writes, 1);
});
