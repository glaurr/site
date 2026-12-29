import { Suspense } from "react";
import type { Metadata } from "next";

import { getDictionary, getLocale } from "@/lib/dictionaries";
import { Account } from "./account";
import { Checker } from "./checker";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const app = dict.microapps.apps.siteChecker;

  return { title: app.title, description: app.summary };
}

export default async function SiteCheckerPage() {
  const lang = await getLocale();
  const dict = await getDictionary();
  const labels = dict.microapps.apps.siteChecker;

  return (
    <div className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-display font-normal">{labels.title}</h1>
      <p className="mt-6 max-w-[52ch] text-lg text-ink-soft">
        {labels.summary}
      </p>

      <Checker lang={lang} labels={labels} />

      <Suspense>
        <Account lang={lang} labels={labels.account} />
      </Suspense>

      <div className="mt-12 border-t border-rule pt-6 text-sm text-ink-soft">
        <p className="max-w-[64ch]">{labels.note}</p>
      </div>
    </div>
  );
}
