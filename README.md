# Source Code for glaurr.com

This repository contains the full source code behind my personal website, portfolio, and integrated micro-apps. Built with bilingual support (English and Romanian).

🌐 **Live Website:** [glaurr.com](https://glaurr.com)

## 💡 About The Architecture

While the public-facing site is fully accessible, this repository exposes the custom infrastructure built behind the scenes. 

Everything on the public side is generated ahead of time and served statically. This ensures pages load immediately and the database stays asleep between edits. Content is written and managed through a private, custom-built admin panel rather than committed as markdown files — meaning publishing a new project takes zero deploys.

I built this without a component library or an off-the-shelf CMS. The UI components, the forms and the admin panel are custom, which keeps the bundle small and gives me full control over the user experience.

I used AI coding assistants for parts of the code. I decided what to build and how it should work, and I reviewed the changes before publishing them.

## 🛠 Tech Stack

- **Framework:** Next.js (App Router) & TypeScript
- **Styling:** Tailwind CSS (Custom components only)
- **Database:** PostgreSQL with Prisma ORM
- **Hosting:** Vercel
