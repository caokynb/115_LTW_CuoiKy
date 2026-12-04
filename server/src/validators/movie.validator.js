const validateMovieInput = (data, isUpdate = false) => {
    const errors = [];
    const {
        title,
        description,
        genres,
        duration,
        releaseDate,
        status,
        ageRating,
        trailerYoutubeId,
    } = data;

    const poster = data.posterUrl !== undefined ? data.posterUrl : data.posterURL;

    if (isUpdate && (!data || Object.keys(data).length === 0)) {
        errors.push('Vui lòng cung cấp ít nhất một trường dữ liệu để cập nhật!');
        return { isValid: false, errors };
    }

    if (!isUpdate || title !== undefined) {
        if (!title || typeof title !== 'string' || title.trim() === '') {
            errors.push('Tên phim không được để trống!');
        }
    }

    if (!isUpdate || description !== undefined) {
        if (!description || typeof description !== 'string' || description.trim() === '') {
            errors.push('Mô tả phim không được để trống!');
        }
    }

    if (!isUpdate || genres !== undefined) {
        if (!Array.isArray(genres) || genres.length === 0) {
            errors.push('Phim phải có ít nhất một thể loại!');
        } else if (genres.some((g) => typeof g !== 'string' || g.trim() === '')) {
            errors.push('Tên mỗi thể loại phải là chuỗi hợp lệ và không được để trống!');
        }
    }

    if (!isUpdate || duration !== undefined) {
        if (duration === undefined || duration === null) {
            errors.push('Thời lượng phim không được để trống!');
        } else if (typeof duration !== 'number' || isNaN(duration) || duration <= 0) {
            errors.push('Thời lượng phim phải là số lớn hơn 0 phút!');
        }
    }

    if (!isUpdate || releaseDate !== undefined) {
        if (!releaseDate || isNaN(Date.parse(releaseDate))) {
            errors.push('Ngày khởi chiếu không đúng định dạng ngày tháng hợp lệ!');
        }
    }

    if (status !== undefined) {
        if (!['now_showing', 'coming_soon', 'ended'].includes(status)) {
            errors.push("Trạng thái phim chỉ chấp nhận 'now_showing', 'coming_soon' hoặc 'ended'!");
        }
    }

    if (ageRating !== undefined) {
        if (!['P', 'K', 'T13', 'T16', 'T18', 'C'].includes(ageRating)) {
            errors.push('Nhãn độ tuổi chỉ chấp nhận P, K, T13, T16, T18 hoặc C!');
        }
    }

    if (!isUpdate || poster !== undefined) {
        if (!poster || typeof poster !== 'string' || poster.trim() === '') {
            errors.push('URL ảnh poster không được để trống!');
        }
    }

    if (data.posterUrls !== undefined) {
        if (!Array.isArray(data.posterUrls)) {
            errors.push('Danh sách posterUrls phải là một mảng URL hợp lệ!');
        } else if (data.posterUrls.length > 6) {
            errors.push('Mỗi phim chỉ được lưu tối đa 6 poster phụ!');
        } else if (
            data.posterUrls.some(
                (url) => typeof url !== 'string' || !/^https?:\/\/.+/i.test(url.trim())
            )
        ) {
            errors.push('Mỗi đường dẫn trong posterUrls phải bắt đầu bằng http:// hoặc https://!');
        }
    }

    if (data.backdropUrl !== undefined && data.backdropUrl !== null && String(data.backdropUrl).trim() !== '') {
        if (typeof data.backdropUrl !== 'string' || !/^https?:\/\/.+/i.test(data.backdropUrl.trim())) {
            errors.push('URL ảnh nền ngang (backdropUrl) phải bắt đầu bằng http:// hoặc https://!');
        }
    }

    if (!isUpdate || trailerYoutubeId !== undefined) {
        if (!trailerYoutubeId || typeof trailerYoutubeId !== 'string' || trailerYoutubeId.trim() === '') {
            errors.push('YouTube Trailer ID không được để trống!');
        }
    }

    return {
        isValid: errors.length === 0,
        errors,
    };
};

module.exports = { validateMovieInput };
