# Runs on the three CSVs you have. In Colab: paste into a new cell and run.
import glob, os, re, shutil
import pandas as pd
import matplotlib.pyplot as plt

NEEDED = ["Farm_Inventory", "seasonal_rainfall", "monthly_series"]
OUT = "results"
os.makedirs(OUT, exist_ok=True)

def find(stem):
    """Newest file called stem.csv or 'stem (n).csv'."""
    pat = re.compile(rf"^{re.escape(stem)}( \(\d+\))?\.csv$")
    hits = [f for f in glob.glob("*.csv") if pat.match(f)]
    return max(hits, key=os.path.getmtime) if hits else None

paths = {s: find(s) for s in NEEDED}
if any(p is None for p in paths.values()):
    from google.colab import files          # ask for upload only if needed
    files.upload()
    paths = {s: find(s) for s in NEEDED}
missing = [s + ".csv" for s, p in paths.items() if p is None]
if missing:
    raise FileNotFoundError("Still missing: " + ", ".join(missing))

def date_column(df):
    low = {c.lower().strip(): c for c in df.columns}
    if "year" in low and "month" in low and pd.api.types.is_numeric_dtype(df[low["month"]]):
        return pd.to_datetime(dict(year=df[low["year"]], month=df[low["month"]], day=1))
    for key in ("date", "month", "year_month", "yearmonth"):
        if key in low and not pd.api.types.is_numeric_dtype(df[low[key]]):
            d = pd.to_datetime(df[low[key]], errors="coerce")
            if d.notna().mean() > 0.9:
                return d
    return None

def is_label(name):
    return bool(re.search(r"(^|_)(id|year|month|lat|lon|latitude|longitude)($|_)", name.lower()))

for stem, path in paths.items():
    df = pd.read_csv(path)
    print(f"\n===== {path}: {df.shape[0]} rows, {df.shape[1]} columns =====")
    print("Columns:", list(df.columns))
    print(df.head().to_string(index=False))
    print("Missing values:", df.isna().sum()[lambda s: s > 0].to_dict() or "none")
    print("Duplicate rows:", df.duplicated().sum())

    values = [c for c in df.select_dtypes("number").columns if not is_label(c)]
    if not values:
        print("No numeric measurement columns to summarise.")
        continue
    df[values].describe().T.to_csv(f"{OUT}/{stem}_overall_stats.csv")

    groups = [c for c in df.select_dtypes(exclude="number").columns
              if 1 < df[c].nunique() <= 60 and c.lower() not in ("date", "month")]
    for g in groups:
        keys = [g] + [c for c in df.columns if c.lower() == "year"]
        df.groupby(keys)[values].mean().round(2).to_csv(f"{OUT}/{stem}_mean_by_{g}.csv")

    dates = date_column(df)
    if dates is None:
        continue
    # One line per category (e.g. ward, sensor, variable), if there are few enough
    split = [g for g in groups if df[g].nunique() <= 10]
    for v in values[:8]:
        plt.figure(figsize=(11, 4))
        if split:
            for name, part in df.groupby(split):
                label = " / ".join(map(str, name))
                part[v].groupby(dates.loc[part.index]).mean().dropna().plot(label=label, marker=".")
            plt.legend(fontsize=7)
        else:
            df[v].groupby(dates).mean().plot(marker=".")
        plt.title(f"{stem}: mean {v}")
        plt.xlabel("Date")
        plt.tight_layout()
        safe = re.sub(r"\W+", "_", v)
        plt.savefig(f"{OUT}/{stem}_{safe}.png", dpi=150)
        plt.show()

shutil.make_archive("farm_results", "zip", OUT)
print("\nSaved:", sorted(os.listdir(OUT)))
try:
    from google.colab import files
    files.download("farm_results.zip")
except ImportError:
    pass
