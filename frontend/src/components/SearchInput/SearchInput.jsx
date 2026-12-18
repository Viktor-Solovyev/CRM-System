export default function SearchInput({ className = "", ...props }) {
  return <input {...props} className={`input search-input ${className}`} type="search" placeholder="Поиск..." />;
}
