import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canManageSprintWorkflow, canManageTaskTemplates, canManageTemplatesForPod } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/page-header";
import { TemplatesEditor, type EditorTemplate } from "./templates-editor";

/**
 * Settings → Sprint Templates: each team (pod) keeps its own templates — a sprint name and its sub-tasks. Admin
 * manages every team; anyone else with "Manage Sprint Templates" (Leads and Cluster Heads by default) manages the
 * team(s) their role covers. The templates are used from "+ Add from templates" on a project's task group and on a
 * sprint's board: each becomes a task with its sub-tasks, assigned to the group's Lead.
 */
export default async function TaskTemplatesPage({ searchParams }: { searchParams: Promise<{ team?: string }> }) {
  const user = await getCurrentUser();
  if (!user || !canManageTaskTemplates(user)) redirect("/");
  const { team } = await searchParams;

  const pods = await prisma.pod.findMany({
    select: { id: true, name: true, clusterId: true, sprintWorkflowEnabled: true, cluster: { select: { name: true } } },
    orderBy: [{ cluster: { name: "asc" } }, { name: "asc" }],
  });
  const teams = pods.filter((p) => canManageTemplatesForPod(user, p));
  if (teams.length === 0) redirect("/");

  // Start on the team asked for, else the user's own team, else the first one.
  const ownPodId = user.roles.find((r) => r.podId && teams.some((t) => t.id === r.podId))?.podId;
  const selected = teams.find((t) => t.id === team) ?? teams.find((t) => t.id === ownPodId) ?? teams[0];

  const [counts, templates] = await Promise.all([
    prisma.taskTemplate.groupBy({
      by: ["podId"],
      where: { podId: { in: teams.map((t) => t.id) } },
      _count: { _all: true },
    }),
    prisma.taskTemplate.findMany({
      where: { podId: selected.id },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
      include: { items: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { name: true } } },
    }),
  ]);
  const usage = templates.length
    ? await prisma.task.groupBy({
        by: ["sourceTemplateId"],
        where: { sourceTemplateId: { in: templates.map((t) => t.id) } },
        _count: { _all: true },
      })
    : [];
  const countByPod = new Map(counts.map((c) => [c.podId, c._count._all]));
  const usedBy = new Map(usage.map((u) => [u.sourceTemplateId, u._count._all]));

  const editorTemplates: EditorTemplate[] = templates.map((t) => ({
    id: t.id,
    name: t.name,
    items: t.items.map((i) => i.name),
    active: t.active,
    usedCount: usedBy.get(t.id) ?? 0,
  }));

  // Team list, grouped by cluster.
  const clusters: { name: string; teams: typeof teams }[] = [];
  for (const t of teams) {
    const last = clusters[clusters.length - 1];
    if (last?.name === t.cluster.name) last.teams.push(t);
    else clusters.push({ name: t.cluster.name, teams: [t] });
  }

  return (
    <div className="page-lg">
      <PageHeader
        title="Sprint Templates"
        description={
          <>
            Each team&apos;s standard sprints of work. Type a template&apos;s name when creating a sprint and its
            sub-tasks become the sprint&apos;s tasks, assigned to the team&apos;s Lead. On a project, “+ Add from
            templates” adds a template as one task with its sub-tasks.
          </>
        }
      />

      <div className={`mt-6 grid gap-6 ${teams.length > 1 ? "lg:grid-cols-[15rem_minmax(0,1fr)]" : ""}`}>
        {teams.length > 1 && (
          <nav aria-label="Teams" className="flex flex-col gap-4 lg:sticky lg:top-20 lg:self-start">
            {clusters.map((c) => (
              <div key={c.name}>
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-gs-gray">{c.name}</p>
                <ul className="mt-1 flex flex-wrap gap-1 lg:flex-col lg:gap-0.5">
                  {c.teams.map((t) => {
                    const active = t.id === selected.id;
                    const n = countByPod.get(t.id) ?? 0;
                    return (
                      <li key={t.id}>
                        <Link
                          href={`/admin/task-templates?team=${t.id}`}
                          aria-current={active ? "page" : undefined}
                          className={`flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm ${
                            active
                              ? "bg-gs-black font-medium text-white"
                              : "border border-gs-gray/15 bg-white hover:border-gs-gray/30 lg:border-transparent lg:bg-transparent lg:hover:bg-white"
                          }`}
                        >
                          <span className="truncate">{t.name}</span>
                          <span className={`text-xs tabular-nums ${active ? "text-white/70" : "text-gs-gray"}`}>{n}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        )}

        <section className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold leading-tight">{selected.name}</h2>
              <p className="text-sm text-gs-gray">{selected.cluster.name}</p>
            </div>
          </div>
          <p
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              selected.sprintWorkflowEnabled
                ? "border-green-200 bg-green-50 text-green-800"
                : "border-gs-gray/15 bg-gs-light/60 text-gs-gray"
            }`}
          >
            {selected.sprintWorkflowEnabled ? (
              <>Sprints are on for this team: templates can go straight into a sprint from the sprint&apos;s board.</>
            ) : (
              <>
                Sprints are off for this team, so its templates are added to a project&apos;s task group (the backlog).{" "}
                {canManageSprintWorkflow(user) ? (
                  <Link href="/admin/sprint-workflow" className="font-medium text-gs-red hover:underline">
                    Turn sprints on in Sprint Workflow
                  </Link>
                ) : (
                  "An Admin can turn sprints on in Sprint Workflow."
                )}
              </>
            )}
          </p>

          <TemplatesEditor key={selected.id} podId={selected.id} teamName={selected.name} templates={editorTemplates} />
        </section>
      </div>
    </div>
  );
}
