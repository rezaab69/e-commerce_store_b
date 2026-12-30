# Runbook: partner themes

How a theme that a partner sent gets reviewed and into the platform ([ADR-028](../adr/0028-partner-themes-are-reviewed-and-built-in.md), [storefront §17](../architecture/05-storefront-and-theme-engine.md); apps are in [app reviews](app-reviews.md)). **Role:** Trust & safety reviews; whoever maintains the repository builds the theme in.

A theme's code runs on the storefront's server, beside the requests of every store. The automated check stops what is never needed, but it does not make hostile code harmless. The review is what does.

## Review

1. In the console, open **Theme reviews**, then the oldest that waits, and **take** it, so that nobody reviews it twice.
2. Read every file that is new or changed. For an update, those come first. Answer the questions on the page; the ones that matter most are whether any code does something its section does not need, and whether text is put together to get past the check.
3. **Return** it with the file and what to change, or **accept** it. The partner reads your note under **Develop apps**; no email is sent, so write to the contact address when it is urgent.

If the code tries to read secrets, to reach the network or to hide what it does, do not only return it: follow [the incident runbook](incidents.md) and suspend the organization's stores ([platform CLI](platform-cli.md)).

## Build it in

1. Download the accepted theme from its page in the console.
2. On a branch, in the repository:

   ```sh
   pnpm themes:import <downloaded file> "<partner name>"
   ```

   It checks the theme once more, writes the package under `themes/`, and prints what is left to register by hand.
3. Do **not** run the theme's code on a machine that holds secrets of the platform. The checks of the pull request run it first, without any.
4. Open the pull request. The quality matrix, the budgets and the visual baselines have to pass as for our own themes. Merge, and deploy as usual.
5. The theme is then in the catalog of every store. The console's **Themes** page takes it out of the catalog again at once, without a release; stores that already use it keep it.
