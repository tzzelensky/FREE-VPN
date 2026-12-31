import MinimalCircularLoader from "./MinimalCircularLoader";

type Props = {
  label?: string;
  className?: string;
};

/** Единый минималистичный круглый индикатор загрузки страницы панели. */
export default function PageLoadingState({
  label = "Загрузка данных…",
  className = "",
}: Props) {
  return (
    <MinimalCircularLoader
      size={54}
      className={`page-loading ${className}`.trim()}
      ariaLabel={label}
    />
  );
}
