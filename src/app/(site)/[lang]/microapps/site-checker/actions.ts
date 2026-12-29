"use server";

import { signIn, signOut } from "@/lib/auth";
import { defaultLocale, isLocale } from "@/lib/locales";

export async function signInWithGitHub(lang: string) {
  const locale = isLocale(lang) ? lang : defaultLocale;
  await signIn("github", { redirectTo: `/${locale}/microapps/site-checker` });
}

export async function signOutVisitor() {
  await signOut({ redirect: false });
}
