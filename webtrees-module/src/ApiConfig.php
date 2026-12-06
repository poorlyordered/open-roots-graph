<?php

declare(strict_types=1);

namespace OpenRoots\WebtreesApi;

use Fisharebest\Webtrees\Webtrees;

/**
 * Where the API token and acting user come from.
 *
 * Only a SHA-256 hash of the token is stored on the webtrees server. Settings are
 * read from environment variables first, then from data/openroots-api.ini.php.
 */
final readonly class ApiConfig
{
    public const string CONFIG_FILE = 'openroots-api.ini.php';

    private function __construct(
        private string $token_sha256,
        private string $user_name,
    ) {
    }

    public static function load(): self
    {
        $file = self::readFile(Webtrees::DATA_DIR . self::CONFIG_FILE);

        return self::fromValues(
            token_sha256: self::env('OPENROOTS_API_TOKEN_SHA256') ?? $file['token_sha256'] ?? '',
            user_name: self::env('OPENROOTS_API_USER') ?? $file['user'] ?? '',
        );
    }

    public static function fromValues(string $token_sha256, string $user_name): self
    {
        return new self(strtolower(trim($token_sha256)), trim($user_name));
    }

    public function isConfigured(): bool
    {
        return preg_match('/^[0-9a-f]{64}$/', $this->token_sha256) === 1 && $this->user_name !== '';
    }

    public function tokenMatches(string $token): bool
    {
        return $token !== '' && $this->isConfigured() && hash_equals($this->token_sha256, hash('sha256', $token));
    }

    public function userName(): string
    {
        return $this->user_name;
    }

    private static function env(string $name): string|null
    {
        $value = getenv($name);

        if (!is_string($value) || $value === '') {
            $value = $_SERVER[$name] ?? null;
        }

        return is_string($value) && $value !== '' ? $value : null;
    }

    /**
     * @return array<string,string>
     */
    private static function readFile(string $path): array
    {
        if (!is_file($path)) {
            return [];
        }

        $values = parse_ini_file($path);

        return is_array($values) ? array_map(static fn (mixed $value): string => (string) $value, $values) : [];
    }
}
