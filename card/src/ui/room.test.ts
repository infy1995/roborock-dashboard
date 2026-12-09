import { roomOf } from './room';
import { NO_ROOM } from './zoom';

// The whole map is drawn at 0.8 of what the view holds, so every room is 1.25
// times what it was. The factor is written out here on purpose.
describe('roomOf', () => {
  const map = { width: 400, height: 300 };

  it('has no room before the view was measured', () => {
    expect(roomOf(null, map)).toBe(NO_ROOM);
    expect(NO_ROOM).toEqual({ x: 1, y: 1 });
  });

  it('leaves a margin around the map in a view of its shape', () => {
    const room = roomOf({ width: 200, height: 150 }, map);
    expect(room.x).toBeCloseTo(1.25);
    expect(room.y).toBeCloseTo(1.25);
  });

  it('adds the margin to the room of a wider view', () => {
    // Three times as wide as the map.
    const room = roomOf({ width: 400, height: 100 }, map);
    expect(room.x).toBeCloseTo(3.75);
    expect(room.y).toBeCloseTo(1.25);
  });

  it('adds the margin to the room of a higher view', () => {
    // Four times as high as the map.
    const room = roomOf({ width: 100, height: 300 }, map);
    expect(room.x).toBeCloseTo(1.25);
    expect(room.y).toBeCloseTo(5);
  });
});
