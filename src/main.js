/** Startup. */

import { commit, paintAll, paintOthers, restoreStaticFolds, select, setLoadingAccount, showSelected } from './app.js';
import { setUpEvents } from './events.js';
import { offers } from './offers.js';
import { active, calcOffer, KEY, load, state, store } from './state.js';
import { cardText, claimText } from './text.js';
import { accountLoader, accountState, setUpAccountSection } from './ui/account-section.js';
import { abandonEntry, setUpEntry, startEntry } from './ui/entry.js';
import { setUpHomeDistance } from './ui/home-distance.js';
import {
  openAccountPage,
  openFicha,
  openLawsPage,
  openSettingsPage,
  resetHistory,
  resetViews,
  returnAfterSignIn,
  setUpNavigation,
  showTab,
} from './ui/navigation.js';
import { setUpPastJob } from './ui/past-job.js';
import { setUpPlaceFields } from './ui/place-field.js';
import { setUpPullRefresh } from './ui/pull-refresh.js';
import { setUpRecord } from './ui/record.js';
import { setUpTooltips } from './ui/tooltips.js';
import { fillForm } from './views/form.js';
import { fillLawFigures } from './views/law-figures.js';
import { fillSettings } from './views/settings.js';

setUpNavigation();
// Before the first paint: the bundle is 218 KB and the account cannot connect without it
accountLoader.preload();
load();
offers.start();
offers.defaultVacations();
fillLawFigures();
restoreStaticFolds();
resetHistory();
setUpEntry({ paint: paintAll, select, showSelected });
setUpEvents();
setUpRecord({ paint: paintAll });
setUpPastJob({ paint: paintAll, showSelected });
setUpTooltips();
setUpPullRefresh();
setUpPlaceFields({ commit, paint: paintAll });
setUpHomeDistance(paintAll);
showTab(store.get(KEY.tab, 'offers'));
fillForm(active());
fillSettings(state.config);
// A saved session with no offers cached here (signed out earlier, new device): its offers are on their way, so
// neither an empty list nor the first-visit templates until the account answers
let loadingAccount = state.firstRun && accountLoader.returningUser();
setLoadingAccount(loadingAccount);
paintAll();
if (state.firstRun && !loadingAccount) startEntry();

accountState.subscribe((event, detail) => {
  const answered = event === 'replaced' || (event === 'account' && accountState.status() !== 'connecting');
  if (loadingAccount && answered) {
    loadingAccount = false;
    setLoadingAccount(false);
    // Replaced: handled below. A failed connect falls back to a first visit, as it did before the wait.
    if (event !== 'replaced') {
      paintAll();
      if (state.placeholderId) startEntry();
    }
  }
  if (event === 'others') paintOthers();
  if (event === 'signedIn') returnAfterSignIn();
  if (event !== 'replaced') return;
  // The offers were replaced: what was open may be gone. An empty account starts like a first visit, with the templates.
  // The offer shown surviving keeps its ficha or step open.
  if (!detail?.activeKept) resetViews();
  offers.defaultVacations();
  fillSettings(state.config);
  select(state.activeId);
  if (state.placeholderId) startEntry();
});
// Hidden, and no request, while storage/account-config.js has no project.
setUpAccountSection().catch(console.error);

/** For tests and the console: the state and a few ways in. Not used by the page. */
window.app = {
  state,
  active,
  calcOffer,
  select,
  showTab: (tab) => {
    resetViews();
    showTab(tab);
  },
  closeEntry: () => {
    abandonEntry();
    resetViews();
  },
  openAccountPage,
  openSettingsPage,
  openLawsPage,
  openFicha,
  cardText,
  claimText,
};
