"use client";

import { useState } from "react";
import {
  ThemeProvider,
  useTheme,
  KindBadge,
  StateChip,
  ShowRow,
  HeroCard,
  SegmentedControl,
  TopBar,
  Button,
  Chip,
  Tag,
  Card,
  Field,
  FieldInput,
  DateTile,
  KindTile,
  Ticket,
  RowMenu,
  Modal,
  Toggle,
} from "@/components/design-system";
import { Plus } from "lucide-react";
import { EmptyState, CenteredMessage } from "@/components/design-system";
import { ListSearchBar } from "@/components/ListSearchBar";
import { SortHeader, type SortConfig } from "@/components/SortHeader";
import { PaginationFooter } from "@/components/PaginationFooter";
import { EditableName } from "@/components/EditableName";
import { PageSkeleton } from "@/components/PageSkeleton";
import { Button as DbkButton } from "@/components/design-system/Button";

function futureDate(daysFromNow: number): {
  month: string;
  day: string;
  year: string;
  dow: string;
} {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return {
    month: d.toLocaleDateString("en-US", { month: "short" }),
    day: String(d.getDate()),
    year: String(d.getFullYear()),
    dow: d.toLocaleDateString("en-US", { weekday: "short" }),
  };
}

function Gallery() {
  const [segment, setSegment] = useState("Upcoming");
  const [chip, setChip] = useState(true);
  const [sw, setSw] = useState(true);
  const [modal, setModal] = useState<"md" | "lg" | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortConfig<"name" | "city">>({ field: "name", dir: "asc" });
  const [page, setPage] = useState(0);
  const [name, setName] = useState("The Fillmore");
  const menuItems = [
    { label: "Edit", hint: "E", onSelect: () => {} },
    { label: "Open page", href: "/shows" },
    { label: "Delete", danger: true, onSelect: () => {} },
  ];
  const row = (
    <div
      tabIndex={0}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "10px 14px",
        borderRadius: "var(--r-md)",
        background: "var(--surface)",
      }}
    >
      <DateTile date="2026-01-24" kind="comedy" />
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 700 }}>Jeff Arcuri</div>
        <div style={{ color: "var(--muted)", fontSize: "var(--fs-body)" }}>
          Beacon Theatre
        </div>
      </div>
      <Tag tone="positive">Have tickets</Tag>
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <Section title="Button">
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Button variant="ink">Ink</Button>
          <Button variant="accent" icon={<Plus size={20} aria-hidden="true" />}>
            Add a show
          </Button>
          <Button variant="soft">Soft</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="soft" size="sm">
            Small
          </Button>
          <Button href="/shows" variant="soft">
            Link
          </Button>
        </div>
      </Section>
      <Section title="Chip, SegmentedControl, Toggle">
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Chip selected={chip} count={12} onClick={() => setChip((c) => !c)}>
            Concerts
          </Chip>
          <Chip selected={false} onClick={() => {}}>
            Theatre
          </Chip>
          <SegmentedControl
            options={["Upcoming", "Past", "Watching"]}
            selected={segment}
            onChange={setSegment}
          />
          <Toggle checked={sw} onChange={setSw} />
        </div>
      </Section>
      <Section title="Tag, KindBadge, StateChip">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Tag>Neutral</Tag>
          <Tag tone="positive">Positive</Tag>
          <Tag tone="concert">Concert</Tag>
          <Tag tone="theatre">Theatre</Tag>
          <Tag tone="comedy">Comedy</Tag>
          <Tag tone="festival">Festival</Tag>
          <KindBadge kind="concert" />
          <KindBadge kind="comedy" />
          <StateChip state="ticketed" />
          <StateChip state="watching" />
        </div>
      </Section>
      <Section title="DateTile, KindTile">
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <DateTile date="2026-01-24" kind="comedy" />
          <DateTile date="2026-02-07" kind="concert" size="sm" />
          <DateTile date={null} kind="theatre" tbd />
          <KindTile kind="festival" />
          <KindTile kind="concert" size="sm" />
        </div>
      </Section>
      <Section title="Card, Field">
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 360 }}>
            <Field label="Seat" hint="Row and number">
              <FieldInput placeholder="Orch C-114" />
            </Field>
            <Field label="Price" error="Enter a number">
              <FieldInput defaultValue="abc" />
            </Field>
          </div>
        </Card>
      </Section>
      <Section title="Ticket">
        <Ticket
          stub={
            <div>
              <div style={{ fontWeight: 800, fontSize: "var(--fs-section)" }}>Jan 24</div>
              <div>Doors 7:00 pm</div>
            </div>
          }
        >
          <div style={{ fontSize: "var(--fs-page)", fontWeight: 800, letterSpacing: "-0.03em" }}>
            Jeff Arcuri
          </div>
          <div>Beacon Theatre</div>
        </Ticket>
      </Section>
      <Section title="RowMenu (hover, focus or right-click with a mouse; More button on touch)">
        <RowMenu label="Jeff Arcuri" items={menuItems}>
          {row}
        </RowMenu>
      </Section>
      <Section title="Modal">
        <div style={{ display: "flex", gap: 10 }}>
          <Button variant="soft" onClick={() => setModal("md")}>
            Open modal
          </Button>
          <Button variant="soft" onClick={() => setModal("lg")}>
            Open large modal
          </Button>
        </div>
        {modal && (
          <Modal title="Edit seat" size={modal} onClose={() => setModal(null)}>
            <Field label="Seat">
              <FieldInput />
            </Field>
            <Button variant="accent" onClick={() => setModal(null)}>
              Save
            </Button>
          </Modal>
        )}
      </Section>
      <Section title="ShowRow">
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <ShowRow
            lean
            hideChevron
            show={{
              kind: "concert",
              state: "past",
              headliner: "Radiohead",
              support: ["Caribou"],
              venue: "Madison Square Garden",
              neighborhood: "Midtown",
              date: { month: "NOV", day: "15", year: "2025", dow: "Sat" },
              paid: 185,
            }}
          />
          <ShowRow
            lean
            hideChevron
            menu={menuItems}
            show={{
              kind: "theatre",
              state: "ticketed",
              headliner: "Hamilton",
              venue: "Richard Rodgers Theatre",
              neighborhood: "Times Square",
              date: futureDate(12),
              seat: "Orch C-114",
              paid: 250,
            }}
          />
        </div>
      </Section>
      <Section title="ListSearchBar, SortHeader, PaginationFooter">
        <div style={{ position: "relative" }}>
          <ListSearchBar value={query} onChange={setQuery} placeholder="Search shows, artists, venues…" />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, padding: "8px 0" }}>
          {(["name", "city"] as const).map((f) => (
            <SortHeader<"name" | "city">
              key={f}
              field={f}
              label={f === "name" ? "Name" : "City"}
              sort={sort}
              onToggle={(field) =>
                setSort((s) => ({ field, dir: s.field === field && s.dir === "asc" ? "desc" : "asc" }))
              }
            />
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <PaginationFooter
            currentPage={page}
            totalPages={5}
            pageSize={12}
            totalItems={50}
            itemLabel="shows"
            onPageChange={setPage}
          />
        </div>
      </Section>
      <Section title="EditableName">
        <EditableName value={name} onSave={setName} />
      </Section>
      <Section title="EmptyState, CenteredMessage">
        <EmptyState
          kind="shows"
          title="Nothing on the horizon"
          body="Watch a show in Discover or add one you already have tickets for, and it lands here."
          action={
            <>
              <DbkButton variant="ink" href="/discover">Find shows in Discover</DbkButton>
              <DbkButton variant="accent" href="/add">Add a show</DbkButton>
            </>
          }
        />
        <CenteredMessage tone="error">Failed to load venues.</CenteredMessage>
      </Section>
      <Section title="PageSkeleton (shows)">
        <PageSkeleton variant="shows" />
      </Section>
      <Section title="HeroCard">
        <HeroCard
          show={{
            headliner: "Hamilton",
            support: ["Leslie Odom Jr.", "Daveed Diggs"],
            venue: "Richard Rodgers Theatre",
            city: "New York, NY",
            seat: "ORCH C-114",
            paid: 250,
            kind: "theatre",
            date: futureDate(12),
            countdown: "in 12 days",
            hasTix: true,
          }}
        />
      </Section>
    </div>
  );
}

function DevContent() {
  const { theme, setTheme, resolved } = useTheme();
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: "100vh",
        background: "var(--bg)",
        color: "var(--ink)",
      }}
    >
      <TopBar active="home" userName="Sample User" userInitials="SU" />
      <main style={{ flex: 1, padding: 40, maxWidth: 1400 }}>
        <h1 style={{ fontSize: "var(--fs-page)", fontWeight: 800, marginBottom: 8 }}>
          Design System Preview
        </h1>
        <p style={{ fontSize: "var(--fs-body)", color: "var(--muted)", marginBottom: 16 }}>
          Theme: {theme} (resolved: {resolved}). Both themes are shown below.
        </p>
        <div style={{ display: "flex", gap: 8, marginBottom: 32 }}>
          {(["dark", "light", "system"] as const).map((t) => (
            <Chip key={t} selected={theme === t} onClick={() => setTheme(t)}>
              {t}
            </Chip>
          ))}
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))",
            gap: 24,
          }}
        >
          {(["light", "dark"] as const).map((t) => (
            <div
              key={t}
              data-theme={t}
              data-testid={`gallery-${t}`}
              style={{
                background: "var(--bg)",
                color: "var(--ink)",
                borderRadius: "var(--r-xl)",
                padding: 24,
                boxShadow: "0 0 0 1px var(--rule)",
              }}
            >
              <div style={{ fontWeight: 800, marginBottom: 16 }}>{t}</div>
              <Gallery />
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section style={{ marginBottom: 32 }}>
      <h2
        style={{
          fontSize: "var(--fs-meta)",
          fontWeight: 700,
          color: "var(--muted)",
          marginBottom: 12,
        }}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function DevComponentsPage() {
  return (
    <ThemeProvider>
      <DevContent />
    </ThemeProvider>
  );
}
