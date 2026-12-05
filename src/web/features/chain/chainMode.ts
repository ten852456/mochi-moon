/** Chain mode is opt-in and can be checked without loading wallet dependencies. */
export const chainOn = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('chain') === '1';
