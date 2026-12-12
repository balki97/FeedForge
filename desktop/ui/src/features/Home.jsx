import React from "react";
import { FileMusic, ArrowRight, Disc3, FolderOpen } from "lucide-react";

function Artwork({ item }) {
  const [failed, setFailed] = React.useState(false);
  const path = item.preview?.cover_path;
  return <span className="home-artwork">{path && !failed
    ? <img src={`file:///${path.replaceAll("\\", "/").split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:")}`} alt="" onError={() => setFailed(true)} />
    : <Disc3 aria-hidden="true" />}</span>;
}

export default function Home({ navigate, chooseFiles, items, selectItem }) {
  const recent = items.slice(-8).reverse();
  return <section className="home-workspace">
    <h1 className="home-title">Workbench</h1>
    <div className="home-sources" role="group" aria-label="Create a FeedPak">
      <button className="source-card" onClick={() => navigate("workspace")} aria-label="Convert files">
        <span className="source-art sleeve-art" aria-hidden="true">
          <span className="record-and-sleeve"><span className="record-disc"/><span className="record-sleeve"/></span>
        </span>
        <span className="source-caption"><span><strong>Convert files</strong><small>Build FeedPaks from Rocksmith archives.</small></span><ArrowRight/></span>
      </button>
      <button className="source-card" onClick={() => navigate("songsterr")} aria-label="Create from Songsterr">
        <span className="source-art tab-art" aria-hidden="true">
          <span className="tab-sheet"><b>TAB</b><span className="tab-staff">
            {["3", "0", "0", "0", "2", "3"].map((fret, string) =>
              <span className="tab-string" key={string} style={{ "--beat": 5 - string }}><i>{fret}</i></span>
            )}
          </span></span>
        </span>
        <span className="source-caption"><span><strong>Create from Songsterr</strong><small>Build FeedPaks from guitar tab links.</small></span><ArrowRight/></span>
      </button>
    </div>
    <div className="home-session">
      <div className="home-session-heading">
        <h2>Session files <span>{items.length}</span></h2>
        <button onClick={() => navigate("feedpak")}>Library &amp; editor<ArrowRight size={16}/></button>
      </div>
      {recent.length ? <div className="home-file-list">{recent.map((item, index) => <button className="home-file-row" key={item.id} onClick={() => selectItem(item)} title={item.path}>
        <span className="home-row-number">{String(index + 1).padStart(2, "0")}</span>
        <Artwork item={item}/>
        <span className="home-file-title"><strong>{item.preview?.title || item.name}</strong><small>{item.error || item.preview?.artist || (["queued", "inspecting"].includes(item.status) ? "Loading artwork and details…" : "No artist information")}</small></span>
        <span className="home-file-album">{item.preview?.album || "—"}</span>
        <span className="home-file-type">{item.sourceType === "feedpak" ? "FeedPak" : "PSARC"}</span>
        <span className={`home-file-status status-${item.status}`}>{item.status.replaceAll("-", " ")}</span>
        <ArrowRight className="home-row-arrow" size={17}/>
      </button>)}</div> : <div className="home-empty">
        <FolderOpen size={26} strokeWidth={1.35} aria-hidden="true"/>
        <h3>Drop a PSARC or FeedPak here</h3>
        <button onClick={chooseFiles}><FileMusic size={15}/>Open package</button>
      </div>}

    </div>
  </section>;
}
