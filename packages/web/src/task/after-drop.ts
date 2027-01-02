/** Focus the title of the screen in view, for a button that goes with what it did. */
const focusTitle = () => {
  requestAnimationFrame(() => {
    [...document.querySelectorAll("h1")].find(title => title.checkVisibility())?.focus();
  });
};

/** What a task's page goes on with once something of it was dropped: the page as it is then, or the list without it. */
export function afterDrop(isThere: boolean) {
  if (isThere) {
    focusTitle();
    return;
  }
  // The list is in view once the page has heard of the address, which it does before this.
  addEventListener("hashchange", focusTitle, { once: true });
  location.hash = "#tasks";
}
