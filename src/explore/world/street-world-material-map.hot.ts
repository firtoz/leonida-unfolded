// Advance on a binding change, including arrival and removal. Clearing a
// table must never make old resolved draws look current again.
export class StreetMaterialMap<Key, Value> extends Map<Key, Value> {
  revision = 0;
  onChange?: (key?: Key) => void;

  protected changed(key: Key) {
    this.onChange?.(key);
    this.revision++;
  }

  override set(key: Key, value: Value) {
    if (this.get(key) !== value) this.changed(key);
    return super.set(key, value);
  }

  override delete(key: Key) {
    const removed = super.delete(key);
    if (removed) this.changed(key);
    return removed;
  }

  override clear() {
    if (this.size) {
      this.revision++;
      this.onChange?.();
    }
    super.clear();
  }
}
