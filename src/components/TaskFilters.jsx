import {
  BATCH_OPTIONS,
  STAGE_OPTIONS,
  TASK_STATUSES,
} from '../data/tasks';

export const SORT_FIELDS = [
  { value: 'excelOrder', label: 'Waterfall Order (Default)' },
  { value: 'startDate', label: 'Start Date' },
  { value: 'endDate', label: 'End Date' },
  { value: 'id', label: 'Task ID' },
];

export default function TaskFilters({
  filters,
  memberOptions,
  onFilterChange,
  onResetFilters,
  hasActiveFilters,
  filteredCount,
  totalCount,
}) {
  const handleChange = (key) => (event) => {
    onFilterChange(key, event.target.value);
  };

  return (
    <section className="filters-card" aria-label="Task search, filters, and sorting">
      <div className="filters-header">
        <div>
          <h2 className="card-heading">Search, Filter &amp; Sort</h2>
          <p className="filters-count">
            Showing <strong>{filteredCount}</strong> of <strong>{totalCount}</strong>{' '}
            tasks
          </p>
        </div>

        <button
          type="button"
          className="btn-reset-filters"
          onClick={onResetFilters}
          disabled={!hasActiveFilters}
        >
          Clear Filters
        </button>
      </div>

      <div className="filters-grid">
        <div className="filter-control filter-search">
          <label htmlFor="task-search" className="filter-label">
            Search (Task ID or Name)
          </label>
          <input
            id="task-search"
            type="search"
            placeholder="e.g. F1, GATE, MySQL..."
            value={filters.search}
            onChange={handleChange('search')}
            className="filter-input"
          />
        </div>

        <div className="filter-control">
          <label htmlFor="filter-member" className="filter-label">
            Assigned Member
          </label>
          <select
            id="filter-member"
            value={filters.member}
            onChange={handleChange('member')}
            className="filter-select"
          >
            <option value="All">All Members</option>
            {memberOptions.map((member) => (
              <option key={member} value={member}>
                {member}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-control">
          <label htmlFor="filter-batch" className="filter-label">
            Batch
          </label>
          <select
            id="filter-batch"
            value={filters.batch}
            onChange={handleChange('batch')}
            className="filter-select"
          >
            <option value="All">All Batches</option>
            {BATCH_OPTIONS.map((batch) => (
              <option key={batch} value={batch}>
                {batch}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-control">
          <label htmlFor="filter-stage" className="filter-label">
            Stage
          </label>
          <select
            id="filter-stage"
            value={filters.stage}
            onChange={handleChange('stage')}
            className="filter-select"
          >
            <option value="All">All Stages</option>
            {STAGE_OPTIONS.map((stage) => (
              <option key={stage} value={stage}>
                {stage}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-control">
          <label htmlFor="filter-status" className="filter-label">
            Status
          </label>
          <select
            id="filter-status"
            value={filters.status}
            onChange={handleChange('status')}
            className="filter-select"
          >
            <option value="All">All Statuses</option>
            {TASK_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
            <option value="Overdue">Overdue</option>
          </select>
        </div>

        <div className="filter-control">
          <label htmlFor="sort-by" className="filter-label">
            Sort By
          </label>
          <div className="sort-group">
            <select
              id="sort-by"
              value={filters.sortBy}
              onChange={handleChange('sortBy')}
              className="filter-select"
            >
              {SORT_FIELDS.map((field) => (
                <option key={field.value} value={field.value}>
                  {field.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn-sort-dir"
              onClick={() =>
                onFilterChange(
                  'sortDir',
                  filters.sortDir === 'asc' ? 'desc' : 'asc'
                )
              }
              title={`Sort ${
                filters.sortDir === 'asc' ? 'descending' : 'ascending'
              }`}
              aria-label={`Sort direction: ${
                filters.sortDir === 'asc' ? 'Ascending' : 'Descending'
              }`}
            >
              {filters.sortDir === 'asc' ? '↑ Asc' : '↓ Desc'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
