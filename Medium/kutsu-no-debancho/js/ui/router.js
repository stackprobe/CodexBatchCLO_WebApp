export const SCREEN_TITLES = Object.freeze({
  closet: '靴箱',
  care: '手入れ記録',
  calendar: '出番カレンダー',
  repairs: '修理ノート',
});

export function createRouter(canLeave) {
  let route = { screen: 'closet' };
  function navigate(next) {
    if (!Object.hasOwn(SCREEN_TITLES, next.screen)) throw new RangeError('画面が見つかりません。');
    if (!canLeave()) return false;
    route = structuredClone(next);
    return true;
  }
  return {
    get route() { return route; },
    navigate,
    resetContext() { route = { screen: route.screen }; },
    back() { return route.returnTo ? navigate(route.returnTo) : false; },
    returnRoute(settings) { return structuredClone({ ...route, settings }); },
  };
}
