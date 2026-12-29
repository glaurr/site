import { initBotId } from "botid/client/core";

/*
  Invisible bot check for the site checker API. It adds its proof only to the
  requests listed here and loads its script on the first one, so other pages
  are not slowed down. The level has to match the one in the API route; basic
  is the free one.
*/
initBotId({
  protect: [
    {
      path: "/api/site-checker/check",
      method: "GET",
      advancedOptions: { checkLevel: "basic" },
    },
  ],
});
